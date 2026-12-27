const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');

async function until(label, check) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const result = await check();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  throw new Error('Timed out waiting for ' + label);
}

exports.run = async function () {
  const report = process.env.MCFPP_HOST_RESULT;
  try {
    const root = vscode.workspace.workspaceFolders[0].uri;
    const pack = vscode.Uri.joinPath(root, 'pack');
    const manifest = require('../package.json');
    await vscode.extensions.getExtension(manifest.publisher + '.' + manifest.name).activate();
    await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(pack, 'assets/test/shaders/core'));
    await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(pack, 'assets/test/shaders/include'));
    await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(pack, 'assets/test/post_effect'));
    const shader = vscode.Uri.joinPath(pack, 'assets/test/shaders/core/demo.vsh');
    const fragment = vscode.Uri.joinPath(pack, 'assets/test/shaders/core/conditional.fsh');
    const include = vscode.Uri.joinPath(pack, 'assets/test/shaders/include/helpers.glsl');
    const effect = vscode.Uri.joinPath(pack, 'assets/test/post_effect/blur.json');
    const source = [
      '#version 330',
      '#include <test:helpers.glsl>',
      '#include <minecraft:fog.glsl>',
      'void main() {',
      '    gl_Position = vec4(helper() * clamp(1.0, 0.0, 1.0));',
      '}',
    ].join('\n');
    const fragmentSource = [
      '#version 330',
      '#include <test:helpers.glsl>',
      'uniform sampler2D Sampler0;',
      'layout(location=0) out vec4 fragColor;',
      'float edgeBlend(float value) { return value; }',
      'void main() {',
      '#ifdef OIT_ACCUMULATE',
      '    float branchAmount = 1.0;',
      '    fragColor = vec4(edgeBlend(branchAmount));',
      '#else',
      '    fragColor = vec4(0.0);',
      '#endif',
      '}',
    ].join('\n');
    const completionLabel = item => typeof item.label === 'string' ? item.label : item.label.label;
    const rpc = (entry, name, ...args) => vscode.commands.executeCommand('vscode.execute' + name + 'Provider', entry, ...args);
    await Promise.all([
      vscode.workspace.fs.writeFile(vscode.Uri.joinPath(pack, 'pack.mcmeta'), Buffer.from('{"pack":{"min_format":[97,1],"max_format":[97,1]}}')),
      vscode.workspace.fs.writeFile(shader, Buffer.from(source)),
      vscode.workspace.fs.writeFile(fragment, Buffer.from(fragmentSource)),
      vscode.workspace.fs.writeFile(include, Buffer.from('float helper() { return 1.0; }')),
      vscode.workspace.fs.writeFile(effect, Buffer.from('{"passes":[{"vertex_shader":"minecraft:core/screenquad","fragment_shader":"minecraft:post/box_blur","output":"minecraft:main"}]}')),
    ]);
    await vscode.window.showTextDocument(shader);
    const doc = await until('Minecraft Shader language detection', () =>
      vscode.workspace.textDocuments.find(doc => doc.uri.toString() === shader.toString() && doc.languageId === 'mcfpp-shader'));
    const editor = await vscode.window.showTextDocument(doc);
    const hovers = await rpc(shader, 'Hover', doc.positionAt(source.indexOf('clamp')));
    assert.match(hovers.flatMap(item => item.contents).map(value => value.value).join('\n'), /registry\.khronos\.org/);
    const locations = await rpc(shader, 'Definition', doc.positionAt(source.indexOf('helpers.glsl')));
    assert.equal(locations[0].uri.toString(), include.toString());
    const fog = await rpc(shader, 'Hover', doc.positionAt(source.indexOf('fog.glsl')));
    assert.match(fog.flatMap(item => item.contents).map(value => value.value).join('\n'), /Minecraft 26\.3/);
    const hostTokens = await vscode.commands.executeCommand('vscode.provideDocumentSemanticTokens', shader);
    assert.ok(hostTokens?.data.length > 0, 'Expected highlighting tokens for shader');
    const candidates = await rpc(shader, 'CompletionItem', doc.positionAt(source.indexOf('helper()') + 3));
    assert.ok(candidates.items.some(item => completionLabel(item) === 'helper'));
    if (process.env.MCFPP_HOST_CAPTURE) {
      editor.selection = new vscode.Selection(doc.positionAt(source.indexOf('clamp')), doc.positionAt(source.indexOf('clamp')));
      await vscode.commands.executeCommand('editor.action.showHover');
      await fs.writeFile(report + '.capture', 'ready');
      await until('shader editor screenshot', () => fs.readFile(report + '.captured', 'utf8').catch(() => undefined));
    }
    const line = doc.lineAt(4);
    const end = line.range.end;
    await editor.edit(edit => edit.delete(new vscode.Range(end.translate(0, -1), end)));
    await until('missing semicolon diagnostic', () => vscode.languages.getDiagnostics(shader)
      .some(diagnostic => diagnostic.source === 'Minecraft Shader' && diagnostic.message === "Expected ';'"));
    await editor.edit(edit => edit.insert(end.translate(0, -1), ';'));
    await until('corrected shader', () => !vscode.languages.getDiagnostics(shader).some(diagnostic => diagnostic.source === 'Minecraft Shader'));
    await vscode.window.showTextDocument(fragment);
    const fragmentDoc = await until('Minecraft fragment shader language detection', () =>
      vscode.workspace.textDocuments.find(open => open.uri.toString() === fragment.toString() && open.languageId === 'mcfpp-shader'));
    const fragmentEditor = await vscode.window.showTextDocument(fragmentDoc);
    async function fragmentCompletions(word, size, index = fragmentSource.indexOf(word)) {
      return (await rpc(fragment, 'CompletionItem', fragmentDoc.positionAt(index + size))).items;
    }
    const call = fragmentSource.indexOf('edgeBlend(branchAmount)');
    assert.ok((await fragmentCompletions('edgeBlend', 5, call)).some(item => completionLabel(item) === 'edgeBlend'));
    const argument = fragmentSource.indexOf('branchAmount)', call);
    assert.ok((await fragmentCompletions('branchAmount', 6, argument)).some(item => completionLabel(item) === 'branchAmount'));
    const formats = await fragmentCompletions('uniform', 4);
    assert.ok(formats.some(item => item.insertText?.value?.includes('layout(std140) uniform')), 'Uniform block snippet was not offered');
    const partial = 'branchAm';
    const argumentStart = fragmentDoc.positionAt(argument);
    await fragmentEditor.edit(edit => edit.replace(
      new vscode.Range(argumentStart, argumentStart.translate(0, 'branchAmount'.length)), partial));
    const caret = argumentStart.translate(0, partial.length);
    fragmentEditor.selection = new vscode.Selection(caret, caret);
    await vscode.commands.executeCommand('editor.action.triggerSuggest');
    await until('accepting a local variable from the suggestion widget', async () => {
      await vscode.commands.executeCommand('acceptSelectedSuggestion');
      return fragmentDoc.getText().includes('edgeBlend(branchAmount)');
    });
    const fragmentEnd = fragmentDoc.lineAt(argumentStart.line).range.end;
    await fragmentEditor.edit(edit => edit.delete(new vscode.Range(fragmentEnd.translate(0, -1), fragmentEnd)));
    await until('missing semicolon in an OIT branch', () => vscode.languages.getDiagnostics(fragment).some(diagnostic =>
      diagnostic.source === 'Minecraft Shader' && diagnostic.range.start.line === argumentStart.line && diagnostic.message === "Expected ';'"));
    await fragmentEditor.edit(edit => edit.insert(fragmentEnd.translate(0, -1), ';'));
    await until('corrected OIT branch', () => !vscode.languages.getDiagnostics(fragment).some(diagnostic => diagnostic.source === 'Minecraft Shader'));
    const argumentRange = new vscode.Range(argumentStart, argumentStart.translate(0, 'branchAmount'.length));
    await fragmentEditor.edit(edit => edit.replace(argumentRange, 'undefinedVar'));
    const hasUndefinedVariable = () => vscode.languages.getDiagnostics(fragment).some(diagnostic =>
      diagnostic.source === 'Minecraft Shader' && diagnostic.message === "Undefined GLSL variable 'undefinedVar'"
        && fragmentDoc.getText(diagnostic.range) === 'undefinedVar');
    await until('undefined variable in an OIT branch', hasUndefinedVariable);
    await vscode.workspace.fs.writeFile(include, Buffer.from('float helper() { return 1.0; }\nconst float undefinedVar = 1.0;'));
    await until('include edited on disk refreshes shader diagnostics', () => !hasUndefinedVariable());
    await vscode.workspace.fs.writeFile(include, Buffer.from('float helper() { return 1.0; }'));
    await until('removed include declaration refreshes shader diagnostics', hasUndefinedVariable);
    await fragmentEditor.edit(edit => edit.replace(argumentRange, 'branchAmount'));
    await until('corrected GLSL variable', () => !vscode.languages.getDiagnostics(fragment).some(diagnostic => diagnostic.source === 'Minecraft Shader'));
    const effectDoc = await vscode.workspace.openTextDocument(effect);
    await vscode.window.showTextDocument(effectDoc);
    const value = effectDoc.getText().indexOf('minecraft:post/box_blur');
    const list = await rpc(effect, 'CompletionItem', effectDoc.positionAt(value + 'minecraft:post/'.length));
    assert.ok(list.items.some(item => completionLabel(item) === 'minecraft:post/box_blur'));
    assert.ok(!list.items.some(item => completionLabel(item) === 'minecraft:post/blur'));
    const checks = ['Verified GLSL and post-effect support in a real VS Code extension host.',
      'Completed an OIT branch variable and function, found the uniform block snippet, and verified that syntax and undefined variable diagnostics update in Problems.',
      'Validated that an include edited on disk updates diagnostics for a shader whose text is unchanged.'];
    if (process.env.MCFPP_SHADER_CLIENT_FIXTURES) {
      const client = path.join(process.env.MCFPP_SHADER_CLIENT_FIXTURES, '26.3.jar');
      await vscode.workspace.getConfiguration('mcfpp', shader)
        .update('shader.minecraftClient', client, vscode.ConfigurationTarget.Workspace);
      const location = await until('read-only vanilla client definition', async () => {
        const results = await rpc(shader, 'Definition', doc.positionAt(source.indexOf('fog.glsl')));
        return results?.find(result => result.uri.scheme === 'mcfpp-shader-archive');
      });
      const vanilla = await vscode.workspace.openTextDocument(location.uri);
      assert.match(vanilla.getText(), /^#ifndef MINECRAFT_FOG_GLSL/m);
      assert.equal(vscode.workspace.fs.isWritableFileSystem(location.uri.scheme), false);
      checks.push('Opened the original Minecraft include from the matching client JAR as a read-only document.');
    }
    await fs.writeFile(report, JSON.stringify({ checks }));
  } catch (error) {
    await fs.writeFile(report, JSON.stringify({ error: error.stack }));
    throw error;
  }
};
