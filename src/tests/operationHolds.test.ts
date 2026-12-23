import {OperationHolds} from '@helpers/sharedOperation';

describe('the holds on a shared piece of work', () => {
  test('let go once the last holder gives up, once; a holder going as it ends lets nothing go', () => {
    const released = vi.fn();
    const holds = new OperationHolds<string>(released);
    holds.hold('a');
    holds.hold('b');
    expect(holds.release('a')).toBe(true);
    expect(released).not.toHaveBeenCalled();
    expect(holds.release('a')).toBe(false);
    expect(holds.release('b')).toBe(true);
    expect(released).toHaveBeenCalledTimes(1);

    const other = vi.fn();
    const ending = new OperationHolds<string>(other);
    ending.hold('a');
    expect(ending.leave('a')).toBe(true);
    expect(other).not.toHaveBeenCalled();
  });

  test('kept by one who never gives up (asked so, or said so as it is let go): never let go', () => {
    const released = vi.fn();
    const kept = new OperationHolds<string>(released);
    kept.hold('a');
    kept.keep();
    kept.release('a');
    let isKept = true;
    const asked = new OperationHolds<string>(released, () => isKept);
    asked.hold('a');
    asked.release('a');
    expect(released).not.toHaveBeenCalled();
    isKept = false;
    asked.hold('b');
    asked.release('b');
    expect(released).toHaveBeenCalledTimes(1);
  });
});
