import type {Page} from '@playwright/test';
import {closeStory, openStory} from '../popupSandbox.helpers';
import {test} from '../workerContext';
import {finishRun, startRun, writeScreen, type Occurrence, type Viewport} from './output';
import {NO_MARKS, prepare, settled, watchErrors, withDeadline} from './sandbox';

const SURFACE = '#auth-pages';
// a card's chunk and its sticker come in after the surface is there
const CARD = `${SURFACE} h1, ${SURFACE} h4`;
const SCENE_DEADLINE = 60_000;
const STEP_TIMEOUT = 8_000;
// more than the lock screen lets through before it asks to wait
const PASSCODE_ATTEMPTS = 7;

// Every sign-in state is opened in the sandbox with the managers of its story (src/components/popupSandbox/stories/authCards.ts),
// so nothing reaches Telegram. The state is played to the line this runner wants photographed.
type Camera = (item: string, failed?: string) => Promise<void>;
type Scene = {
  story: string,
  /** What the card shows once it has come up; a state the card ends in is shot after each step. */
  play?: (page: Page, shoot: Camera) => Promise<void>
};

const pages = (page: Page) => page.locator(SURFACE);
const field = (page: Page) => pages(page).locator('input:not([type="hidden"]), .input-field-input[contenteditable]').first();

async function typeCode(page: Page, value: string) {
  await field(page).waitFor({state: 'visible', timeout: STEP_TIMEOUT});
  await field(page).focus();
  await page.keyboard.type(value);
}

async function typeAndEnter(page: Page, value: string) {
  await typeCode(page, value);
  await page.keyboard.press('Enter');
}

/** The country field takes the focus first, and its list covers the number's field */
async function enterPhone(page: Page, value: string) {
  const phone = pages(page).locator('.input-field-phone .input-field-input');
  await phone.focus();
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
}

/** The answer of a stubbed manager lands a moment after the press */
const answered = (page: Page) => page.waitForTimeout(700);

const confirmPopup = (page: Page) => page.locator('.popup.active .popup-buttons button').first();

async function confirmThrough(page: Page, shoot: Camera, prefix: string, steps: number) {
  for(let step = 1; step <= steps; ++step) {
    await page.locator('.popup.active').last().waitFor({state: 'visible', timeout: STEP_TIMEOUT});
    await page.waitForTimeout(400);
    await shoot(`${prefix}-confirm${step}`);
    await confirmPopup(page).click();
    await page.waitForTimeout(500);
  }
}

// * by its class, not its text: the run may be in any language
const forgotLink = (page: Page) => pages(page).locator('[class*="forgotLink"] a');

const codeAndError = (suffix: string, value = '12345'): Scene['play'] => async(page, shoot) => {
  await typeCode(page, value);
  await answered(page);
  await shoot(suffix);
};

const SCENES: Record<string, Scene> = {
  phone: {
    story: 'auth/phoneFloodWait',
    play: async(page, shoot) => {
      await enterPhone(page, '+15551234567');
      await answered(page);
      await shoot('phone-flood');
    }
  },
  phoneInvalid: {
    story: 'auth/phoneInvalid',
    play: async(page, shoot) => {
      await enterPhone(page, '+15551234567');
      await answered(page);
      await shoot('phone-invalid');
    }
  },

  codeApp: {story: 'auth/codeApp'},
  codeCall: {story: 'auth/codeCall'},
  codeSms: {story: 'auth/codeSms', play: codeAndError('codeSms-invalid')},
  codeUnknown: {story: 'auth/codeUnknown'},
  codeMissedCall: {story: 'auth/codeMissedCall'},
  codeFragment: {story: 'auth/codeFragment'},
  codeFloodWait: {story: 'auth/codeFloodWait', play: codeAndError('codeFloodWait-flood')},
  codeExpired: {story: 'auth/codeExpired', play: codeAndError('codeExpired-expired')},
  codeWord: {
    story: 'auth/codeWord',
    play: async(page, shoot) => {
      await typeAndEnter(page, 'xyz');
      await shoot('codeWord-beginning-invalid');
      await field(page).fill('Telegram');
      await page.keyboard.press('Enter');
      await answered(page);
      await shoot('codeWord-invalid');
    }
  },
  codeWordPlain: {story: 'auth/codeWordPlain'},
  codePhrase: {story: 'auth/codePhrase'},
  codePhraseBeginning: {story: 'auth/codePhraseBeginning'},
  codeResendSms: {
    story: 'auth/codeResendSms',
    play: async(page, shoot) => {
      // * by where it stands, not by its text, which a translated pack changes
      await pages(page).locator('[class*="cardLink"] a').first().click();
      await page.waitForTimeout(300);
      await shoot('codeResendSms-resending');
    }
  },
  codeResendCall: {story: 'auth/codeResendCall'},
  codeResendFragment: {story: 'auth/codeResendFragment'},
  codeEmail: {
    story: 'auth/codeEmail',
    play: async(page, shoot) => {
      await pages(page).locator('a').last().click();
      await confirmThrough(page, shoot, 'codeEmail', 1);
    }
  },
  codeEmailResetPending: {story: 'auth/codeEmailResetPending'},
  codeEmailPleaseWait: {story: 'auth/codeEmailPleaseWait'},
  codeEmailNeedPremium: {
    story: 'auth/codeEmailNeedPremium',
    play: async(page, shoot) => {
      await pages(page).locator('a').last().click();
      await confirmThrough(page, shoot, 'codeEmailNeedPremium', 1);
      await confirmThrough(page, shoot, 'codeEmailNeedPremium-refused', 1);
    }
  },

  password: {story: 'auth/password'},
  passwordWrong: {
    story: 'auth/passwordWrong',
    play: async(page, shoot) => {
      await typeAndEnter(page, 'not the password');
      await answered(page);
      await shoot('passwordWrong-wrong');
    }
  },
  passwordNoRecovery: {
    story: 'auth/passwordNoRecovery',
    play: async(page, shoot) => {
      await forgotLink(page).click();
      await confirmThrough(page, shoot, 'passwordNoRecovery', 3);
    }
  },
  passwordResetWait: {
    story: 'auth/passwordResetWait',
    play: async(page, shoot) => {
      await forgotLink(page).click();
      await confirmThrough(page, shoot, 'passwordResetWait', 3);
    }
  },
  emailRecover: {
    story: 'auth/emailRecover',
    play: async(page, shoot) => {
      await typeCode(page, '123456');
      await answered(page);
      await shoot('emailRecover-invalid');
    }
  },
  qr: {story: 'auth/qr'},
  signUp: {
    story: 'auth/signUp',
    play: async(page, shoot) => {
      await pages(page).locator('.input-field-input').first().fill('Alex');
      await shoot('signUp-typed');
    }
  }
};

/** Scenes drawn in the same worker go through one page, so a test is a group of them. */
const GROUPS: Record<string, string[]> = {
  phone: ['phone', 'phoneInvalid', 'password', 'passwordWrong', 'passwordNoRecovery', 'passwordResetWait', 'emailRecover'],
  codes: ['codeApp', 'codeCall', 'codeSms', 'codeUnknown', 'codeMissedCall', 'codeFragment', 'codeFloodWait', 'codeExpired'],
  codesWords: ['codeWord', 'codeWordPlain', 'codePhrase', 'codePhraseBeginning', 'codeResendSms', 'codeResendCall', 'codeResendFragment'],
  codesEmail: ['codeEmail', 'codeEmailResetPending', 'codeEmailPleaseWait', 'codeEmailNeedPremium', 'qr', 'signUp']
};

const DEACTIVATED = [
  ['version', 'Deactivated.Version.Title', 'Deactivated.Version.Subtitle'],
  ['tabs', 'Deactivated.Title', 'Deactivated.Subtitle'],
  ['otherClient', 'Deactivated.OtherClient.Title', 'Deactivated.OtherClient.Subtitle'],
  // what onStartImportFailed shows when the app's files did not load
  ['loadFailed', 'Deactivated.LoadFailed.Title', 'Deactivated.LoadFailed.Subtitle']
] as const;

test.afterAll(() => {
  finishRun();
});

// the lock screen writes the attempts it counts into the account's storage and the sandbox's number of accounts changes its text:
// a context of this test's own keeps them from the next one
test.use({freshContext: true});

/** `written`: how many of the errors the last shot recorded */
function makeCamera(page: Page, {viewport, errors, takeErrors, marked, surface = SURFACE}: {
  viewport: Viewport,
  /** What went wrong so far: the camera adds what the page reported */
  errors: string[],
  takeErrors: () => string[],
  marked: boolean,
  surface?: string
}) {
  const camera: Camera & {written: number} = Object.assign(async(item: string, failed?: string) => {
    await settled(page, surface).catch((err: Error) => failed ??= err.message);
    if(!marked) failed ??= NO_MARKS;
    if(failed && !errors.includes(failed)) errors.push(failed);
    errors.push(...takeErrors());
    camera.written = errors.length;
    const occurrences: Occurrence[] = marked ? await page.evaluate(() => window.__langMarks!.scan()) : [];
    await writeScreen(page, {surface: 'auth', item, viewport, theme: 'day', occurrences, errors: [...errors], failed});
  }, {written: 0});
  return camera;
}

for(const [group, names] of Object.entries(GROUPS)) test(`sign-in states (${group})`, async({page: firstPage}, testInfo) => {
  let page = firstPage;
  const {width, height} = page.viewportSize()!;
  const viewport = {name: testInfo.project.name, w: width, h: height};
  startRun({runner: 'auth', viewport});

  let takeErrors = watchErrors(page);
  let marked = await prepare(page);

  for(const name of names) {
    const scene = SCENES[name];
    const errors: string[] = [];
    takeErrors();
    const shoot = makeCamera(page, {viewport, errors, takeErrors, marked});
    const recordFailure = () => writeScreen(page, {
      surface: 'auth', item: `${name}-failed`, viewport, theme: 'day', occurrences: [], errors, failed: errors[errors.length - 1]
    }).catch(() => {});

    const walk = async() => {
      const opened = await openStory(page, scene.story);
      if(opened) return shoot(name, `threw while opening: ${opened}`);

      const missing: string | undefined = await page.waitForSelector(CARD, {timeout: STEP_TIMEOUT}).then((): undefined => undefined, (err) => err.message.split('\n')[0]);
      await page.waitForTimeout(500);
      await shoot(name, missing);
      await scene.play?.(page, shoot).catch((err) => shoot(`${name}-failed`, `play: ${(err as Error).message.split('\n')[0]}`));
    };

    // * a scene past its deadline may still be waiting to click: it goes with its page, and the next scene gets a new one
    const timedOut = await withDeadline(walk(), SCENE_DEADLINE, () => {}).then(() => false, (err) => {
      errors.push((err as Error).message);
      return true;
    });
    errors.push(...takeErrors());
    if(timedOut) {
      await recordFailure();
      const context = page.context();
      await page.close().catch(() => {});
      page = await context.newPage();
      takeErrors = watchErrors(page);
      marked = await prepare(page);
      continue;
    }

    // * what went wrong after the last shot is in no record yet
    if(errors.length > shoot.written) await recordFailure();
    await closeStory(page, {surface: SURFACE}).catch(() => false);
  }
});

test('the tab deactivated screens', async({page}, testInfo) => {
  const {width, height} = page.viewportSize()!;
  const viewport = {name: testInfo.project.name, w: width, h: height};
  startRun({runner: 'auth', viewport});

  const takeErrors = watchErrors(page);
  const marked = await prepare(page);

  for(const [variant, title, subtitle] of DEACTIVATED) {
    const errors: string[] = [];
    await page.evaluate(async({title, subtitle}) => {
      const {showDeactivatedScreen} = await window.e2eImport('/src/pages/deactivatedScreen.ts');
      showDeactivatedScreen({title, subtitle, onClick: () => {}});
    }, {title, subtitle});
    await page.waitForTimeout(400);
    await makeCamera(page, {viewport, errors, takeErrors, marked, surface: '.popup-instance-deactivated.active'})(`deactivated-${variant}`);

    await page.evaluate(() => {
      window.popupSandbox.closePopups();
      document.body.classList.remove('deactivated');
    });
    await page.waitForSelector('.popup-instance-deactivated', {state: 'detached', timeout: STEP_TIMEOUT}).catch(() => {});
  }
});

test('the passcode lock screen', async({page}, testInfo) => {
  const {width, height} = page.viewportSize()!;
  const viewport = {name: testInfo.project.name, w: width, h: height};
  startRun({runner: 'auth', viewport});

  const takeErrors = watchErrors(page);
  const marked = await prepare(page);
  const shoot = makeCamera(page, {viewport, errors: [], takeErrors, marked, surface: '.passcode-lock-screen'});

  const lock = async(accounts: number) => {
    await page.evaluate(async(accounts) => {
      const {default: sessionStorage} = await window.e2eImport('/src/lib/sessionStorage.ts');
      await sessionStorage.set({number_of_accounts: accounts});
      const {default: PasscodeLockScreenController} = await window.e2eImport('/src/components/passcodeLock/passcodeLockScreenController.tsx');
      await PasscodeLockScreenController.lock();
    }, accounts);
    await page.locator('.passcode-lock-screen input').first().waitFor({state: 'visible', timeout: STEP_TIMEOUT});
    await page.waitForTimeout(600);
  };

  const unlock = async() => {
    await page.evaluate(async() => {
      const {default: PasscodeLockScreenController} = await window.e2eImport('/src/components/passcodeLock/passcodeLockScreenController.tsx');
      PasscodeLockScreenController.unlock();
    });
    await page.waitForSelector('.passcode-lock-screen', {state: 'detached', timeout: STEP_TIMEOUT}).catch(() => {});
  };

  try {
    await lock(2);
    await shoot('passcode-lock-accounts');
    await unlock();

    await lock(1);
    await shoot('passcode-lock');

    const input = page.locator('.passcode-lock-screen .input-field-input');
    for(let attempt = 1; attempt <= PASSCODE_ATTEMPTS; ++attempt) {
      await input.focus();
      await page.keyboard.press('Control+A');
      await page.keyboard.type('wrong' + attempt);
      await page.locator('.passcode-lock-screen button.btn-primary').click();
      await page.waitForTimeout(500);
      if(attempt === 1) await shoot('passcode-lock-wrong');
    }
    await shoot('passcode-lock-too-many');

    await page.locator('.passcode-lock-screen [data-text-link]').click();
    await page.waitForTimeout(600);
    await shoot('passcode-lock-logout');
    await page.keyboard.press('Escape');
  } catch(err) {
    await shoot('passcode-lock-failed', `play: ${(err as Error).message.split('\n')[0]}`);
  }
});
