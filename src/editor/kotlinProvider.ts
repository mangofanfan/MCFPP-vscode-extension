/** Source navigation for Kotlin MNI providers when no Kotlin symbol provider is installed. */
export interface KotlinTarget { name: string; offset: number; detail: string }

export function kotlinProvider(text: string, owner: string) {
    const name = owner.slice(owner.lastIndexOf('.') + 1);
    const expectedPackage = owner.slice(0, Math.max(0, owner.lastIndexOf('.')));
    const masked = text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g,
        value => value.replace(/[^\r\n]/g, ' '));
    const declaredPackage = /^\s*package\s+([\w.]+)/m.exec(masked)?.[1] ?? '';
    if (declaredPackage !== expectedPackage) return;
    const declarations = masked.matchAll(/\b(?:class|object|interface)\s+([\w$]+)/g);
    let type: KotlinTarget | undefined;
    for (const declaration of declarations) {
        if (declaration[1] !== name) continue;
        const offset = declaration.index + declaration[0].lastIndexOf(name);
        type = { name, offset, detail: declaration[0] };
        break;
    }
    if (!type && !name.endsWith('Kt')) return;
    const members: KotlinTarget[] = [];
    let previousHeader = 0;
    const functions = masked.matchAll(/\bfun\s+(?:<[^{}()]*?>\s+)?(?:[^\s(]+\.)?`?([\w$]+)`?\s*\(/g);
    for (const fn of functions) {
        const annotations = masked.slice(previousHeader, fn.index);
        previousHeader = fn.index + fn[0].length;
        if (!/@(?:[\w.]+\.)?(?:MNIFunction|MNIMacro|JvmStatic)\b/.test(annotations)) continue;
        const member = fn[1];
        const offset = fn.index + fn[0].lastIndexOf(member);
        const end = text.indexOf('\n', offset);
        const detail = text.slice(fn.index, end < 0 ? text.length : end).trimEnd();
        members.push({ name: member, offset, detail });
    }
    return { type, members };
}
