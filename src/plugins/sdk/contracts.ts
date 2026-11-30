/*
 * What a plugin assumes about core code it patches or reads, checked against
 * the source by `src/plugins/tests/contracts.test.ts`. Runs without importing
 * the (huge) core modules, so it is fast and cannot be fooled by a module that
 * fails to load in jsdom.
 */

export type PatchContract = {
  /** Repo-relative path of the core file. */
  file: string,
  /** Class the members belong to (checked to exist in the file). */
  className: string,
  /** Methods the plugin patches or calls. */
  methods?: string[],
  /** Fields the plugin reads or writes. */
  fields?: string[]
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Returns the list of problems; empty when the contract holds. */
export function checkContract(contract: PatchContract, source: string): string[] {
  const problems: string[] = [];
  const where = `${contract.file} (${contract.className})`;

  if(!new RegExp(`\\bclass\\s+${escape(contract.className)}\\b`).test(source)) {
    problems.push(`${where}: class not found`);
  }

  for(const method of contract.methods ?? []) {
    // `  public async foo(`, `  private foo<T>(`, `  foo = (` …
    const re = new RegExp(
      `^\\s*(?:(?:public|private|protected|static|async|override)\\s+)*${escape(method)}\\s*(?:<[^>]*>)?\\s*(?:\\(|=\\s*(?:async\\s*)?\\()`,
      'm'
    );
    if(!re.test(source)) problems.push(`${where}: method "${method}" not found`);
  }

  for(const field of contract.fields ?? []) {
    // a class field or getter at line start, or a constructor parameter
    // property — which needs an access modifier, so plain parameters don't count
    const getter = new RegExp(`^\\s*(?:(?:public|private|protected|static)\\s+)*get\\s+${escape(field)}\\s*\\(`, 'm');
    const re = new RegExp(
      `(?:^\\s*(?:(?:public|private|protected|readonly|static)\\s+)*|[(,]\\s*(?:public|private|protected|readonly)\\s+(?:readonly\\s+)?)${escape(field)}[?!]?\\s*[:=;]`,
      'm'
    );
    if(!re.test(source) && !getter.test(source)) problems.push(`${where}: field "${field}" not found`);
  }

  return problems;
}

/** What the SDK itself (`ui.ts`) assumes about core. */
export const SDK_CONTRACTS: PatchContract[] = [{
  file: 'src/components/sidebarLeft/index.ts',
  className: 'AppSidebarLeft',
  methods: ['isCollapsed', 'createTab', 'closeTabsBefore']
}];
