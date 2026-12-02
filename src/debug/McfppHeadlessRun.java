import java.io.IOException;
import java.io.InputStreamReader;
import java.io.PrintWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.concurrent.TimeUnit;

/** Present DSB's rendered chat and query output in the VS Code task terminal. */
public final class McfppHeadlessRun {
    public static void main(String[] args) throws Exception {
        Path outputs = Files.createFile(Path.of(args[0]));
        Process child = new ProcessBuilder(Arrays.copyOfRange(args, 1, args.length))
                .redirectError(ProcessBuilder.Redirect.INHERIT).start();
        Thread cleanup = new Thread(child::destroyForcibly);
        Runtime.getRuntime().addShutdownHook(cleanup);
        int code;
        var output = new PrintWriter(System.out, false, System.console() == null ? StandardCharsets.UTF_8 : System.out.charset());
        try (var events = new McfppRunOutput.Tail(outputs, text -> {
            output.print(text);
            output.flush();
        })) {
            // DSB reports execution failures on stdout as well as setting its exit status.
            StringBuilder diagnostic = new StringBuilder();
            Thread reader = Thread.startVirtualThread(() -> collectDiagnostic(child, diagnostic));
            while (!child.waitFor(150, TimeUnit.MILLISECONDS)) events.poll();
            reader.join();
            code = child.exitValue();
            if (code != 0) System.err.print(diagnostic);
            events.finish();
        } finally {
            if (child.isAlive()) child.destroyForcibly();
            Runtime.getRuntime().removeShutdownHook(cleanup);
        }
        if (code != 0) System.exit(code);
    }

    private static void collectDiagnostic(Process child, StringBuilder diagnostic) {
        try (var reader = new InputStreamReader(child.getInputStream(), StandardCharsets.UTF_8)) {
            char[] buffer = new char[2048];
            for (int count; (count = reader.read(buffer)) != -1;) {
                diagnostic.append(buffer, 0, count);
                if (diagnostic.length() > 8192) diagnostic.delete(0, diagnostic.length() - 8192);
            }
        } catch (IOException error) {
            diagnostic.append(error.getMessage());
        }
    }
}
