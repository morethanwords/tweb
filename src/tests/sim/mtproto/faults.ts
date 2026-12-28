export type FaultRule = {
  /** a method's name for `calls`, an update's for `updates`; without it every one */
  match?: string | RegExp,
  /** how many times it works, once if not given */
  times?: number
};

export type CallFault = FaultRule & (
  /** the request is refused and does nothing: `{code: 420, type: 'FLOOD_WAIT_5'}`, `{code: 500, type: 'INTERNAL'}` */
  {error: {code: number, type: string}} |
  /** done at once, answered later */
  {answerAfter: number} |
  /** done, and the connection breaks before the answer */
  {loseAnswer: true} |
  {answerTwice: true}
);

export type UpdateFault = FaultRule & (
  /** never comes: a hole in the pts for the client to find */
  {drop: true} |
  {after: number} |
  {twice: true} |
  /** held until so many others have gone past it */
  {behind: number}
);

type Active<T> = {rule: T, left: number};

export class Faults {
  private calls: Active<CallFault>[] = [];
  private updates: Active<UpdateFault>[] = [];

  public onCall(rule: CallFault) {
    this.calls.push({rule, left: rule.times ?? 1});
    return this;
  }

  public onUpdate(rule: UpdateFault) {
    this.updates.push({rule, left: rule.times ?? 1});
    return this;
  }

  /** The rules nothing has matched yet: a test whose fault has never happened proves nothing */
  public get unused() {
    return [...this.calls, ...this.updates].filter(({rule, left}) => left === (rule.times ?? 1)).map(({rule}) => rule);
  }

  public takeCall(method: string) {
    return take(this.calls, [method]);
  }

  /** By the names of all the updates in one packet, the packet's own among them */
  public takeUpdate(names: string[]) {
    return take(this.updates, names);
  }
}

function take<T extends FaultRule>(list: Active<T>[], names: string[]): T | undefined {
  const found = list.find(({rule: {match}, left}) => left > 0 &&
    (match === undefined || names.some((name) => typeof(match) === 'string' ? name === match : match.test(name))));
  if(found) --found.left;
  return found?.rule;
}
