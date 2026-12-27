import java.io.IOException;
import java.net.URI;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipFile;

import org.eclipse.lsp4j.jsonrpc.services.JsonRequest;
import top.mcfpp.language.shader.ShaderEditor;

/** Runs Minecraft shader queries in the same process as the MCFPP language server. */
public final class ShaderRequests {
    private final ShaderEditor editor = new ShaderEditor();
    private final ExecutorService interactive = worker("MCFPP shader editor");
    private final ExecutorService diagnostics = worker("MCFPP shader diagnostics");
    private final Map<Path, Snapshot> documents = new LinkedHashMap<>(16, 0.75f, true);
    private long revision;

    public record Query(String uri, String text, int offset, String locale, String operation,
                        List<String> roots, Map<String, String> overlays, String client) {}
    public record ArchiveEntry(String path, String entry) {}
    public record Invalidation(Boolean reindex) {}
    private record Input(String text, List<String> roots, Map<String, String> overlays, String client) {}
    private record Snapshot(Input input, ShaderEditor.Document document) {}

    @JsonRequest("mcfpp/shader")
    public CompletableFuture<Object> query(Query query) {
        return CompletableFuture.supplyAsync(() -> {
            var document = document(query);
            if (document == null) return null;
            return switch (query.operation()) {
                case "diagnostics" -> document.diagnostics();
                case "completion" -> document.completion(query.offset(), query.locale());
                case "information" -> document.information(query.offset(), query.locale());
                case "highlights" -> document.highlights();
                default -> null;
            };
        }, query.operation().equals("diagnostics") ? diagnostics : interactive);
    }

    @JsonRequest("mcfpp/shadersChanged")
    public CompletableFuture<Void> changed(Invalidation invalidation) {
        synchronized (documents) {
            if (invalidation == null || !Boolean.FALSE.equals(invalidation.reindex())) editor.invalidate();
            revision++;
            documents.clear();
        }
        return CompletableFuture.completedFuture(null);
    }

    @JsonRequest("mcfpp/shaderArchiveEntry")
    public CompletableFuture<String> archiveEntry(ArchiveEntry query) {
        return CompletableFuture.supplyAsync(() -> {
            try (var zip = new ZipFile(query.path())) {
                var entry = zip.getEntry(query.entry());
                if (entry == null || entry.isDirectory() || entry.getSize() > 16_000_000) return null;
                try (var input = zip.getInputStream(entry)) {
                    return Base64.getEncoder().encodeToString(input.readAllBytes());
                }
            } catch (IOException invalid) {
                return null;
            }
        }, interactive);
    }

    private ShaderEditor.Document document(Query query) {
        var file = path(query.uri());
        var input = new Input(query.text(), query.roots(), query.overlays(), query.client());
        long expectedRevision;
        synchronized (documents) {
            var previous = documents.get(file);
            if (previous != null && previous.input.equals(input)) return previous.document;
            expectedRevision = revision;
        }
        Map<Path, String> unsaved = new LinkedHashMap<>();
        input.overlays.forEach((uri, content) -> unsaved.put(path(uri), content));
        var roots = input.roots.stream().map(ShaderRequests::path).toList();
        var client = input.client == null || input.client.isBlank() ? null : Path.of(input.client).toAbsolutePath().normalize();
        var document = editor.open(file, input.text, unsaved, roots, client);
        synchronized (documents) {
            if (revision == expectedRevision) {
                documents.put(file, new Snapshot(input, document));
                if (documents.size() > 32) documents.remove(documents.keySet().iterator().next());
            }
        }
        return document;
    }

    private static ExecutorService worker(String name) {
        return Executors.newSingleThreadExecutor(runnable -> {
            var thread = new Thread(runnable, name);
            thread.setDaemon(true);
            return thread;
        });
    }

    private static Path path(String uri) { return Path.of(URI.create(uri)).toAbsolutePath().normalize(); }
}
