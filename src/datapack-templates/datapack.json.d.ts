interface DatapackJson {
  /** 编译的目标Minecraft版本。仅支持正式版版本号 */
  version: string;
  /** 项目的源代码目录。文件的命名空间根据文件相对于源代码目录的相对路径决定 */
  sourcePath: string;
  /** 数据包的描述。是一个原始 JSON 文本 */
  description: string;
  /** 数据包的默认命名空间 */
  namespace: string;
  /** 调用的jar包装的库 */
  jar: string[];
  /** 数据包的输出路径。数据包、库文件将会输出在此目录下 */
  targetPath: string;
  /** 是否 *不* 生成数据包。默认为false */
  noDatapack: false;
  /** 编译参数 */
  compileArgs: string[];
}
