export interface LintFinding {
  ruleId: string;
  message: string;
  severity: "error" | "warning";
  start: number;
  end: number;
  fix?: { start: number; end: number; text: string };
}
export function lintDocument(
  source: string,
  filename: string,
): Promise<LintFinding[]>;
export function organizeImportEdits(
  source: string,
): { start: number; end: number; text: string }[];
export function fixDocument(source: string, filename: string): Promise<string>;
export function formatDocument(
  source: string,
  filename: string,
  options?: {
    trusted?: boolean;
    fix?: boolean;
    tabSize?: number;
    insertSpaces?: boolean;
  },
): Promise<string>;
