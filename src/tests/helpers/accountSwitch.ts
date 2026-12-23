import type {Mock} from 'vitest';
import {onTestFinished} from 'vitest';
import {getCurrentAccount, setAccountSwitchingTo} from '@lib/accounts/getCurrentAccount';

/**
 * The tab starts switching to the account it does not show: what the one it shows started is of an account session on
 * its way out. The switch is over once the test is.
 */
export function startAccountSwitch() {
  setAccountSwitchingTo(getCurrentAccount() === 1 ? 2 : 1);
  onTestFinished(() => {
    setAccountSwitchingTo(undefined);
  });
}

/**
 * A call of `mock` - a question or a lookup the code under test waits for - starts the switch (startAccountSwitch), so
 * what that code does after it is of a session on its way out. `mock` is reset once the test is over.
 */
export function switchAccountOnCall(mock: Mock) {
  mock.mockImplementation(async() => {
    startAccountSwitch();
  });
  onTestFinished(() => {
    mock.mockReset();
  });
}
