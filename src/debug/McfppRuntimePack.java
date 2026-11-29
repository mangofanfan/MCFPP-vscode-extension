import java.nio.file.Path;
import top.mcfpp.api.resources.VanillaPacks;

/** Prepare the same target-version pack that the compiler uses for debugging and tests. */
public final class McfppRuntimePack {
    public static void main(String[] args) throws Exception {
        var kind = VanillaPacks.Kind.valueOf(args[2]);
        System.out.println(VanillaPacks.flatten(Path.of(args[0]), Path.of(args[1]), kind, args[3]));
    }
}
