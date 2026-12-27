import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.URI;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.regex.Pattern;

import org.eclipse.lsp4j.*;
import org.eclipse.lsp4j.jsonrpc.Launcher;
import org.eclipse.lsp4j.jsonrpc.services.JsonRequest;
import org.eclipse.lsp4j.services.LanguageClient;
import top.mcfpp.api.resources.PackResources;
import top.mcfpp.api.resources.PackResources.Key;
import top.mcfpp.api.resources.PackResources.Reference;
import top.mcfpp.language.DependencyResources;
import top.mcfpp.language.ProjectConfiguration;
import top.mcfpp.language.VersionPreprocessor;
import top.mcfpp.lsp.*;

/** Adds compiler resource queries to the same LSP process and symbol index used by the editor. */
public final class McfppVscodeServer {
    private final MCFPPLanguageServer server = new MCFPPLanguageServer(true);
    private static final Pattern SECTION = Pattern.compile("^\\s*\\[([^]]+)]\\s*(?:#.*)?$");
    private static final Pattern ENTRY = Pattern.compile("^\\s*[\"']([^\"']*)[\"']\\s*=\\s*[\"']([^\"']*)[\"']");
    private static final Range ORIGIN = new Range(new Position(0, 0), new Position(0, 0));
    public static void main(String[] args) throws Exception {
        var extra = new McfppVscodeServer();
        var launcher = new Launcher.Builder<LanguageClient>().setLocalServices(List.of(extra.server, extra, new ShaderRequests()))
                .setClassLoader(LanguageClient.class.getClassLoader()).setRemoteInterface(LanguageClient.class)
                .setInput(System.in).setOutput(System.out).create();
        extra.server.connect(launcher.getRemoteProxy());
        launcher.startListening().get();
    }
    public record Project(String manifest, String config, Map<String, String> overlays) {
        ProjectConfiguration read() throws IOException {
            Path file = Path.of(URI.create(manifest));
            return config == null ? ProjectConfiguration.read(file) : ProjectConfiguration.parse(file, config);
        }
        String text(Path path) throws IOException {
            if (overlays != null) for (var entry : overlays.entrySet())
                if (Path.of(entry.getKey()).equals(path)) return entry.getValue();
            return Files.readString(path);
        }
    }
    public record Target(Key key, String uri, Range range, boolean generated, boolean dependency) {}
    public record ImportQuery(String uri, String name, String namespace) {}
    @JsonRequest("mcfpp/importCandidates")
    public CompletableFuture<List<String>> importCandidates(ImportQuery query) {
        Path source = Path.of(URI.create(query.uri()));
        Path manifest = ProjectConfiguration.find(source);
        if (manifest == null) return CompletableFuture.completedFuture(List.of());
        try {
            var project = ProjectConfiguration.read(manifest);
            String current = query.namespace() == null ? project.namespaceFor(source) : query.namespace();
            Path tests = project.root().resolve("src/test/mcfpp");
            boolean includeTests = source.startsWith(tests);
            return server.getMCFPPTextDocumentService().workspaceSymbolsAsync(query.name()).thenApply(symbols -> {
                var candidates = new TreeSet<String>();
                for (var symbol : symbols) {
                    if (!symbol.getTopLevel() || symbol.getReceiverType() != null || symbol.isExternal() ||
                        symbol.getAccessModifier() != MCFPPAccessModifier.PUBLIC ||
                        !symbol.getName().equals(query.name()) || !symbol.getUri().startsWith("file:")) continue;
                    Path file = Path.of(URI.create(symbol.getUri()));
                    if ((!file.startsWith(project.sourcePath()) && !(includeTests && file.startsWith(tests))) ||
                        !manifest.equals(ProjectConfiguration.find(file))) continue;
                    String ns = symbol.getNamespaceName();
                    if (ns == null) ns = project.namespaceFor(file);
                    if (ns.equals(current)) return List.<String>of();
                    if (!ns.isEmpty()) candidates.add(ns);
                }
                return List.copyOf(candidates);
            });
        } catch (IOException | IllegalArgumentException e) {
            return CompletableFuture.completedFuture(List.of());
        }
    }
    public record PackPath(String path, boolean directory) {}
    public record ChangedPacks(List<String> uris) {}
    @JsonRequest("mcfpp/packChanged")
    public CompletableFuture<Void> packChanged(ChangedPacks changes) {
        server.getMCFPPTextDocumentService().refreshProjectIndex(changes.uris());
        return CompletableFuture.completedFuture(null);
    }
    public record SourceText(String uri, String text) {}
    public record SourceDocument(String uri) {}
    @JsonRequest("mcfpp/runnables")
    public CompletableFuture<List<MCFPPRunnable>> runnables(SourceDocument document) {
        return server.getMCFPPTextDocumentService().runnables(document.uri());
    }

    @JsonRequest("mcfpp/inactiveRanges")
    public CompletableFuture<List<VersionPreprocessor.InactiveRange>> inactiveRanges(SourceText source) {
        return CompletableFuture.supplyAsync(() -> {
            try {
                Path config = ProjectConfiguration.find(Path.of(URI.create(source.uri())));
                String version = config == null ? VersionPreprocessor.DEFAULT_VERSION : ProjectConfiguration.read(config).version();
                return VersionPreprocessor.preprocess(source.text(), version).inactiveRanges();
            } catch (IOException | IllegalArgumentException e) {
                // Syntax diagnostics report incomplete directives while the document is being edited.
                return List.of();
            }
        });
    }
    public record FileQuery(String uri, String text, String data, String assets, String source, String version) {
        Key owner() {
            var path = Path.of(URI.create(uri));
            var key = PackResources.definition(Path.of(data), path, false);
            return key == null ? PackResources.definition(Path.of(assets), path, true) : key;
        }
        List<Reference> refs() {
            var file = Path.of(URI.create(uri));
            String name = file.getFileName().toString();
            if (name.equals("mcfpp.toml")) return entrypointReferences(text);
            if (name.endsWith(".mcfpp") && file.startsWith(Path.of(source)))
                return PackResources.references(VersionPreprocessor.process(text, version), null, true);
            if (name.equals("sounds.json") && file.startsWith(Path.of(assets))) return PackResources.soundReferences(text);
            var key = owner();
            return key == null ? List.of() : PackResources.references(text, key, false);
        }
    }
    public record Resources(String data, String assets, String source, String version, String namespace,
            Map<String, String> entrypoints, List<String> overrides, List<Target> targets, List<PackPath> packs) {}
    private static List<Path> files(Path directory, Path output) throws IOException {
        if (!Files.isDirectory(directory)) return List.of();
        try (var paths = Files.walk(directory)) {
            return paths.filter(p -> !p.startsWith(output) && Files.isRegularFile(p)).toList();
        }
    }
    @JsonRequest("mcfpp/resourceIndex")
    public CompletableFuture<Resources> index(Project project) {
        return CompletableFuture.supplyAsync(() -> {
            try {
                var config = project.read();
                var targets = new ArrayList<Target>();
                for (var assets : List.of(false, true)) {
                    Path root = assets ? config.assetsPath() : config.dataPath();
                    for (var file : files(root, config.targetPath())) {
                        var key = PackResources.definition(root, file, assets);
                        String uri = file.toUri().toString();
                        if (key != null) targets.add(new Target(key, uri, ORIGIN, false, false));
                        if (assets && file.getFileName().toString().equals("sounds.json")
                                && root.relativize(file).getNameCount() == 2) {
                            String ns = file.getParent().getFileName().toString(), text = project.text(file);
                            PackResources.sounds(ns, text).forEach((sound, offset) ->
                                    targets.add(new Target(sound, uri, range(text, offset, offset), false, false)));
                        }
                    }
                }
                addPackDependencies(config, targets);
                var packs = config.packs().stream().map(pack ->
                        new PackPath(pack.path().toString(), Files.isDirectory(pack.path()))).toList();
                return new Resources(config.dataPath().toString(), config.assetsPath().toString(), config.sourcePath().toString(),
                        config.version(), config.namespace(), config.entrypoints(), config.resourceOverrides(), targets, packs);
            } catch (IllegalArgumentException e) { return null; } // Incomplete manifest during editing.
            catch (IOException e) { throw new UncheckedIOException(e); }
        });
    }
    private static void addPackDependencies(ProjectConfiguration config, List<Target> targets) throws IOException {
        var localKeys = new HashSet<Key>();
        targets.forEach(target -> localKeys.add(target.key()));
        var seen = new HashSet<>(localKeys);
        var dependencies = DependencyResources.scan(config.packs(), config.version(), config.root(),
                failure -> System.err.println("MCFPP pack dependencies: " + failure.getMessage()));
        for (var dependency : dependencies) {
            var key = dependency.key();
            if (!key.kind().startsWith("tag/") && (localKeys.contains(key)
                    || !dependency.bundle() && seen.contains(key))) continue;
            var file = dependency.file();
            Range location = dependency.offset() == 0 ? ORIGIN : range(Files.readString(file), dependency.offset(), dependency.offset());
            targets.add(new Target(key, file.toUri().toString(), location, false, true));
            seen.add(key);
        }
    }
    @JsonRequest("mcfpp/resourceCallbacks")
    public CompletableFuture<List<Target>> callbacks(CallbackQuery resources) {
        Path source = Path.of(resources.source());
        var documentService = server.getMCFPPTextDocumentService();
        var symbolsRequest = resources.document() == null ? documentService.workspaceSymbolsAsync("")
                : documentService.workspaceSymbolsForDocument(resources.document());
        return symbolsRequest.thenApply(symbols -> {
            var targets = new ArrayList<Target>();
            for (var symbol : symbols) {
                if (symbol.getKind() != SymbolKind.Function || !symbol.getTopLevel() || symbol.isStdlib()
                        || !symbol.getParameters().isEmpty() || !symbol.getUri().startsWith("file:")
                        || !Path.of(URI.create(symbol.getUri())).startsWith(source)) continue;
                String ns = symbol.getNamespaceName() == null ? resources.namespace() : symbol.getNamespaceName();
                String declared = ns + ":" + symbol.getName();
                String emitted = ns + ":" + snake(symbol.getName());
                add(targets, new Key("function", emitted), symbol, true);
                if (symbol.isNative() || symbol.getReceiverType() != null
                        || symbol.getAccessModifier() != MCFPPAccessModifier.PUBLIC
                        || symbol.getTypeName() != null && !symbol.getTypeName().equals("void")) continue;
                add(targets, new Key("callback", declared), symbol, false);
                resources.entrypoints().forEach((id, callback) -> {
                    if (declared.equals(callback) && PackResources.validId(id)) add(targets, new Key("function", id), symbol, true);
                });
            }
            return targets;
        });
    }
    public record CallbackQuery(String source, String namespace, Map<String, String> entrypoints, String document) {}
    private static void add(List<Target> targets, Key key, MCFPPSymbol symbol, boolean generated) {
        targets.add(new Target(key, symbol.getUri(), symbol.getSelectionRange(), generated, false));
    }
    private static String snake(String name) {
        var result = new StringBuilder();
        for (int i = 0; i < name.length(); i++) {
            char c = name.charAt(i);
            if (Character.isUpperCase(c)) { if (i != 0) result.append('_'); result.append(Character.toLowerCase(c)); }
            else if (Character.isLowerCase(c) || Character.isDigit(c) || "_-.".indexOf(c) >= 0) result.append(c);
            else result.append('u').append(Integer.toHexString(c));
        }
        return result.toString();
    }
    @JsonRequest("mcfpp/resourceReferences")
    public CompletableFuture<List<Reference>> references(FileQuery file) {
        return CompletableFuture.completedFuture(file.refs());
    }
    @JsonRequest("mcfpp/resourceOwner")
    public CompletableFuture<Key> owner(FileQuery file) {
        return CompletableFuture.completedFuture(file.owner());
    }
    private static List<Reference> entrypointReferences(String text) {
        var refs = new ArrayList<Reference>();
        boolean entries = false;
        int offset = 0;
        for (var line : text.split("\n", -1)) {
            var section = SECTION.matcher(line.stripTrailing());
            if (section.matches()) entries = section.group(1).trim().equals("entrypoints");
            else if (entries) {
                var entry = ENTRY.matcher(line);
                if (entry.find()) for (int i = 1; i <= 2; i++) refs.add(new Reference(
                        new Key(i == 1 ? "function" : "callback", entry.group(i)),
                        offset + entry.start(i), offset + entry.end(i), false, ""));
            }
            offset += line.length() + 1;
        }
        return refs;
    }
    public record UsageQuery(Project project, Key key) {}
    public record Usage(Location location, String suffix, boolean tag) {}
    @JsonRequest("mcfpp/resourceUsages")
    public CompletableFuture<List<Usage>> usages(UsageQuery query) {
        return CompletableFuture.supplyAsync(() -> {
            try {
                var project = query.project(); var config = project.read();
                var files = new LinkedHashSet<Path>();
                files.add(config.file());
                for (var root : List.of(config.sourcePath(), config.dataPath(), config.assetsPath()))
                    files.addAll(files(root, config.targetPath()));
                var result = new ArrayList<Usage>();
                for (var file : files) {
                    String name = file.getFileName().toString();
                    if (!(name.endsWith(".json") || name.endsWith(".mcfunction") || name.endsWith(".mcfpp") || name.equals("mcfpp.toml"))) continue;
                    String uri = file.toUri().toString(), text = project.text(file);
                    var source = new FileQuery(uri, text, config.dataPath().toString(), config.assetsPath().toString(),
                            config.sourcePath().toString(), config.version());
                    for (var ref : source.refs()) if (query.key().equals(ref.key()))
                        result.add(new Usage(new Location(uri, range(text, ref.start(), ref.end())), ref.suffix(), text.charAt(ref.start()) == '#'));
                }
                return result;
            } catch (IOException e) { throw new UncheckedIOException(e); }
        });
    }
    private static Range range(String text, int start, int end) {
        int line = 0, base = 0; Position from = null;
        for (int i = 0; i <= end; i++) {
            if (i == start) from = new Position(line, i - base);
            if (i == end) return new Range(from, new Position(line, i - base));
            if (text.charAt(i) == '\n') { line++; base = i + 1; }
        }
        throw new IllegalArgumentException("Invalid source range");
    }
}
