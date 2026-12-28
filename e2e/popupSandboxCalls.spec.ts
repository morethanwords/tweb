import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import {nextFrames, openStory, preparePopupSandbox} from './popupSandbox.helpers';

declare global {
  interface Window {
    acceptedCalls: number;
    sandboxCall: any;
    groupCallController: any;
    groupCallTestLevels: Map<number, number>;
    groupCallTestGlides: string[];
  }
}

test.describe('incoming call accept hold', () => {
  async function countAccepts(page: Page) {
    await page.evaluate(async() => {
      const {default: CallInstance} = await window.e2eImport('/src/lib/calls/callInstance.ts');
      window.acceptedCalls = 0;
      CallInstance.prototype.acceptCall = async function() {
        ++window.acceptedCalls;
      };
    });
  }

  const accepted = (page: Page) => page.evaluate(() => window.acceptedCalls);

  test('a call that comes up under a run of presses is not answered by them', async({page}) => {
    await preparePopupSandbox(page, false);
    await countAccepts(page);

    expect(await openStory(page, 'call/incomingRinging')).toBeNull();
    const accept = page.getByRole('button', {name: 'Accept', exact: true});
    await expect(accept).toBeEnabled();
    await page.waitForTimeout(700);
    const box = (await accept.boundingBox())!;
    await page.evaluate(() => window.popupSandbox.closePopups());
    await expect(accept).toHaveCount(0);

    let pressing = true;
    const presses = (async() => {
      while(pressing) {
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await page.waitForTimeout(150);
      }
    })();
    expect(await openStory(page, 'call/incomingRinging')).toBeNull();
    await expect(accept).toBeEnabled();
    await page.waitForTimeout(1500);
    pressing = false;
    await presses;
    expect(await accepted(page)).toBe(0);

    await page.waitForTimeout(700);
    await accept.click();
    await expect.poll(() => accepted(page)).toBe(1);
  });
});

test('a call to a busy line says so before it closes', async({page}) => {
  await preparePopupSandbox(page, false);
  await page.evaluate(async() => {
    const {default: CallInstance} = await window.e2eImport('/src/lib/calls/callInstance.ts');
    const {overrideConnectionState} = CallInstance.prototype;
    CallInstance.prototype.overrideConnectionState = function(...args: any[]) {
      window.sandboxCall = this;
      return overrideConnectionState.apply(this, args);
    };
  });
  const panel = page.locator('.popup-call');
  const button = (name: string) => panel.getByRole('button', {name, exact: true});
  const meetBusyLine = async() => {
    expect(await openStory(page, 'call/outgoingRinging')).toBeNull();
    await expect(button('Mute')).toBeEnabled();
    await page.evaluate(() => window.sandboxCall.hangUp('phoneCallDiscardReasonBusy', true));
    await expect(panel.locator('.call-description')).toHaveText('Busy');
  };

  await meetBusyLine();
  for(const name of ['Settings', 'Camera', 'Screen', 'Mute']) await expect(button(name)).toBeDisabled();
  await page.waitForTimeout(1000);
  await expect(panel.locator('.call-description')).toHaveText('Busy');
  await expect(panel).toHaveCount(0);

  await meetBusyLine();
  // the header has a Close of its own
  await panel.locator('.call-buttons.is-second').getByRole('button', {name: 'Close', exact: true}).click();
  await expect(panel).toHaveCount(0, {timeout: 1000});
});

test.describe('group call and conference', () => {
  type Row = {peerId: number, speaking: boolean, painted: number, green: boolean, transform: string};

  test('an open but silent microphone uses the same neutral colour as a muted one', async({page}) => {
    await preparePopupSandbox(page, false);
    const colors = await page.evaluate(async() => {
      const {getColorByMutedState, GROUP_CALL_PARTICIPANT_MUTED_STATE: states} =
        await window.e2eImport('/src/components/groupCall/index.tsx');
      return {
        open: getColorByMutedState(states.UNMUTED),
        muted: getColorByMutedState(states.MUTED),
        hand: getColorByMutedState(states.HAND),
        speaking: getColorByMutedState(states.SPEAKING)
      };
    });
    expect(colors.open).toEqual(colors.muted);
    expect(colors.open).not.toEqual(colors.hand);
    expect(colors.open).not.toEqual(colors.speaking);
  });

  for(const dir of ['ltr', 'rtl'] as const) test(`reopening a wide video chat places the encryption pill without sliding it (${dir})`, async({page}) => {
    await page.setViewportSize({width: 1280, height: 900});
    await preparePopupSandbox(page, false);
    await page.evaluate((dir) => window.popupSandbox.setDirection(dir), dir);
    expect(await openStory(page, 'call/conference')).toBeNull();
    const panel = page.locator('.group-call');
    const handle = page.locator('.popup-group-call > .movable-element-resize-handler-side-e');
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 320, box.y + box.height / 2, {steps: 8});
    await page.mouse.up();
    await expect(panel).toHaveClass(/is-big-layout/);
    await panel.locator('> .group-call-header .popup-close').click();
    await expect(panel).toHaveCount(0);

    await page.evaluate(() => {
      (window as any).encryptionPillSlides = [];
      document.addEventListener('transitionrun', (event: TransitionEvent) => {
        if((event.target as HTMLElement).classList.contains('encryption-badge-track') && event.propertyName === 'translate') {
          (window as any).encryptionPillSlides.push(event.propertyName);
        }
      });
    });
    expect(await openStory(page, 'call/conference')).toBeNull();
    await expect(panel).toHaveClass(/is-big-layout/);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await page.evaluate(() => (window as any).encryptionPillSlides)).toEqual([]);
    const pill = (await page.locator('.encryption-badge-card').boundingBox())!;
    const column = (await panel.locator('> .popup-body').boundingBox())!;
    expect(Math.abs(pill.x + pill.width / 2 - column.x - column.width / 2)).toBeLessThan(2);
  });

  for(const story of ['call/conferenceRejoining', 'call/conferenceRejoiningUnlisted']) test(`a conference reconnecting takes the microphone and the camera for when it is back (${story})`, async({page}) => {
    await preparePopupSandbox(page, false);
    await page.evaluate(() => {
      (window as any).captures = 0;
      const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = (...args) => {
        ++(window as any).captures;
        return getUserMedia(...args);
      };
    });
    expect(await openStory(page, story)).toBeNull();
    const panel = page.locator('.group-call');
    await expect(panel.locator('.group-call-description').first()).toHaveText('Connecting...');
    const microphone = panel.locator('button.group-call-microphone-button');
    const camera = panel.getByRole('button', {name: 'Camera', exact: true});
    const screen = panel.getByRole('button', {name: 'Screen', exact: true});

    await expect(panel.getByText('Unmute', {exact: true})).toBeVisible();
    await microphone.click();
    await expect(panel.getByText('Mute', {exact: true})).toBeVisible();
    await expect(camera).toBeEnabled();
    await camera.click();
    await expect(camera).toHaveAttribute('aria-pressed', 'true');
    if(await screen.count()) await expect(screen).toBeDisabled();
    expect(await page.evaluate(() => (window as any).captures)).toBe(0);

    await panel.getByRole('button', {name: 'Leave', exact: true}).click();
    await expect(panel).toHaveCount(0);
  });

  for(const dir of ['ltr', 'rtl'] as const) test(`a recorded video chat is marked so, and says it on a press (${dir})`, async({page}) => {
    await preparePopupSandbox(page, false);
    await page.evaluate((dir) => window.popupSandbox.setDirection(dir), dir);
    expect(await openStory(page, 'call/groupCall')).toBeNull();
    const mark = page.locator('.group-call > .group-call-header .group-call-recording');
    await expect(mark).toBeHidden();

    const record = (recorded: boolean) => page.evaluate((recorded) => {
      const {groupCall} = window.groupCallController;
      const update = {...groupCall.groupCall, record_start_date: recorded ? 1 : undefined};
      groupCall.groupCall = update;
      (window as any).rootScope.dispatchEvent('group_call_update', update);
    }, recorded);

    await record(true);
    await expect(mark).toBeVisible();
    await expect(mark).toHaveAttribute('aria-label', 'The audio stream is being recorded.');
    await mark.click();
    await expect(page.locator('.toast')).toHaveText('The audio stream is being recorded.');

    await record(false);
    await expect(mark).toBeHidden();
  });

  test('a camera press under way when the conference starts reconnecting leaves the camera free', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'call/conference')).toBeNull();
    const panel = page.locator('.group-call');
    const camera = panel.getByRole('button', {name: 'Camera', exact: true});
    await page.evaluate(async() => {
      const {default: groupCallsController} = await window.e2eImport('/src/lib/calls/groupCallsController.ts');
      const instance = groupCallsController.groupCall;
      const toggle = instance.toggleVideoSharing.bind(instance);
      instance.toggleVideoSharing = () => {
        instance.toggleVideoSharing = toggle;
        return new Promise(() => {});
      };
    });
    await camera.click();
    await expect(camera).toBeDisabled();

    await page.evaluate(async() => {
      const {default: groupCallsController} = await window.e2eImport('/src/lib/calls/groupCallsController.ts');
      const instance = groupCallsController.groupCall;
      instance.holdForConferenceRejoin({onEnd: () => {}, onMediaChange: () => {}});
      instance.connections.main.connection.iceConnectionState = 'closed';
      instance.dispatchEvent('state', instance.state);
    });
    await expect(panel.locator('.group-call-description').first()).toHaveText('Connecting...');
    await expect(camera).toBeEnabled();
    await camera.click();
    await expect(camera).toHaveAttribute('aria-pressed', 'true');
  });

  function readRows(page: Page): Promise<Row[]> {
    return page.evaluate(() => {
      return [...document.querySelectorAll<HTMLElement>('.group-call-participant')].map((row) => {
        const canvas = row.querySelector<HTMLCanvasElement>('.group-call-participant-blobs');
        let painted = 0, red = 0, green = 0;
        if(canvas) {
          const {data} = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
          for(let i = 0; i < data.length; i += 4) {
            if(data[i + 3]) {
              ++painted;
              red += data[i];
              green += data[i + 1];
            }
          }
        }

        return {
          peerId: +row.dataset.peerId!,
          speaking: !!row.querySelector('.group-call-participant-status.is-speaking'),
          painted,
          green: green > red,
          transform: row.querySelector<HTMLElement>('.dialog-avatar')!.style.transform
        };
      });
    });
  }

  test('a speaker\'s avatar gets waves while they speak, and loses them once they are silent', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'call/groupCall')).toBeNull();
    await page.waitForSelector('.group-call-participant .dialog-avatar');

    await page.evaluate(() => {
      const instance = window.groupCallController.groupCall;
      const peerIds = [...document.querySelectorAll<HTMLElement>('.group-call-participant')].map((row) => +row.dataset.peerId!);
      window.groupCallTestLevels = new Map(peerIds.map((peerId) => [peerId, 0.2]));
      instance.sampleSpeakingLevels = () => [...window.groupCallTestLevels];
    });

    await expect.poll(async() => (await readRows(page)).filter((row) => row.speaking && row.painted).length).toBeGreaterThan(0);
    const settled = (row: Row) => row.speaking ?
      row.painted > 500 && row.green && /^scale\(0\.9\d*\)$/.test(row.transform) :
      row.painted === 0 && row.transform === '';
    await expect.poll(async() => (await readRows(page)).filter((row) => !settled(row)).map((row) => row.peerId)).toEqual([]);

    await page.evaluate(() => window.groupCallTestLevels.clear());
    await expect.poll(async() => (await readRows(page)).every((row) => !row.painted && !row.transform), {timeout: 5000}).toBe(true);
  });

  test('the rows under someone who leaves slide up, and the first fill just appears', async({page}) => {
    await preparePopupSandbox(page, false);
    // Rows can land one by one — a row's participant read from the worker, a page loaded by
    // scrolling — while the sandbox places them all within one task, which would hide a glide on
    // the fill: each row's place is held back a task here.
    await page.evaluate(async() => {
      const path = '/src/components/groupCall/participantsList.ts';
      const {prototype} = (await window.e2eImport(path)).default;
      const getParticipant = prototype.getParticipant;
      prototype.getParticipant = async function(...args: any[]) {
        await new Promise((resolve) => setTimeout(resolve));
        return getParticipant.apply(this, args);
      };
    });

    await page.evaluate(() => {
      window.groupCallTestGlides = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function(this: HTMLElement, ...args: Parameters<Element['animate']>) {
        if(this.classList.contains('group-call-participant') && JSON.stringify(args[0]).includes('translateY')) {
          window.groupCallTestGlides.push(this.dataset.peerId!);
        }

        return animate.apply(this, args);
      };
    });

    expect(await openStory(page, 'call/groupCallCrowd')).toBeNull();
    const count = await page.evaluate(async() => (await window.groupCallController.groupCall.participants).size);
    await expect.poll(() => page.locator('.group-call-participant').count()).toBe(count);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await page.evaluate(() => window.groupCallTestGlides)).toEqual([]);

    const leave = () => page.evaluate(async() => {
      const instance = window.groupCallController.groupCall;
      const rows = [...document.querySelectorAll<HTMLElement>('.group-call-participant')];
      for(let index = 1; index < rows.length - 1; ++index) {
        const participant = await instance.getParticipantByPeerId(+rows[index].dataset.peerId!);
        if(participant.pFlags.self) {
          continue;
        }

        const viewport = rows[index].closest('.scrollable')!.getBoundingClientRect();
        const height = rows[index].getBoundingClientRect().height;
        const below = rows.slice(index + 1).filter((row) => {
          const top = row.getBoundingClientRect().top;
          return top + height > viewport.top && top - height < viewport.bottom;
        }).map((row) => row.dataset.peerId!);
        (window as any).rootScope.dispatchEvent('group_call_participant', {
          groupCallId: instance.id,
          participant: {...participant, pFlags: {...participant.pFlags, left: true}}
        });
        return {below, left: rows[index].dataset.peerId!};
      }
      throw new Error('No non-self participant found');
    });
    const glidesBut = (left: string) => page.evaluate((left) => window.groupCallTestGlides.filter((peerId) => peerId !== left), left);

    const offscreen = await leave();
    expect(offscreen.below).toEqual([]);
    await expect.poll(() => page.locator('.group-call-participant').count()).toBe(count - 1);
    await nextFrames(page);
    expect(await glidesBut(offscreen.left)).toEqual([]);

    // the next one to leave in the middle of the view, clear of the end of the list: a list scrolled
    // to its end would scroll back as it shortens, moving every row
    await page.locator('.group-call-participants-scrollable').evaluate((element) => {
      const row = element.querySelectorAll('.group-call-participant')[1];
      const viewport = element.getBoundingClientRect();
      element.scrollTop += row.getBoundingClientRect().top - (viewport.top + viewport.height / 2);
    });
    let rowsBefore = -1;
    await expect.poll(async() => {
      await nextFrames(page);
      const rows = await page.locator('.group-call-participant').count();
      const still = rows === rowsBefore;
      rowsBefore = rows;
      return still;
    }).toBe(true);
    await page.evaluate(() => window.groupCallTestGlides.length = 0);
    const inView = await leave();
    expect(inView.below.length).toBeGreaterThan(0);
    await expect.poll(() => glidesBut(inView.left)).toEqual(inView.below);
  });

  test('a participant\'s menu stays open through updates that change nothing it shows, and goes on one that does', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'call/groupCallCrowd')).toBeNull();
    await page.waitForSelector('.group-call-participant .dialog-avatar');

    const peerId = await page.evaluate(async() => {
      const instance = window.groupCallController.groupCall;
      for(const row of document.querySelectorAll<HTMLElement>('.group-call-participant')) {
        const participant = await instance.getParticipantByPeerId(+row.dataset.peerId!);
        if(!participant.pFlags.self) return row.dataset.peerId!;
      }
      throw new Error('No non-self participant found');
    });
    await page.locator(`.group-call-participant[data-peer-id="${peerId}"]`).click({button: 'right'});
    const menu = page.locator('.group-call-participant-menu.active');
    await expect(menu).toBeVisible();

    const update = (fields: {pFlags?: object, [key: string]: unknown}) => page.evaluate(async({peerId, fields}) => {
      const instance = window.groupCallController.groupCall;
      const participant = await instance.getParticipantByPeerId(+peerId);
      (window as any).rootScope.dispatchEvent('group_call_participant', {
        groupCallId: instance.id,
        participant: {...participant, ...fields, pFlags: {...participant.pFlags, ...fields.pFlags}}
      });
      const {doubleRaf} = await window.e2eImport('/src/helpers/schedulers.ts');
      await doubleRaf();
    }, {peerId, fields});

    await update({});
    await update({active_date: 1, volume: 5000});
    await expect(menu).toBeVisible();

    await update({pFlags: {muted_by_you: true}});
    await expect(menu).toBeHidden();
  });

  test('the encryption key opens into a card and folds back on Escape or a click outside', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'call/conference')).toBeNull();
    const card = page.locator('.encryption-badge-card');
    const overlay = page.locator('.encryption-badge-overlay');
    await expect(card).toHaveAttribute('aria-expanded', 'false');
    await expect(overlay).toBeHidden();
    let pill = (await card.boundingBox())!;
    await expect.poll(async() => {
      const previous = pill;
      await page.waitForTimeout(100);
      pill = (await card.boundingBox())!;
      return pill.y === previous.y && pill.x === previous.x;
    }).toBe(true);

    const centerOffset = async() => {
      const [box, panel] = await Promise.all([card.boundingBox(), page.locator('.group-call').boundingBox()]);
      return Math.abs(box!.y + box!.height / 2 - (panel!.y + panel!.height / 2));
    };

    await card.click();
    await expect(card).toHaveAttribute('aria-expanded', 'true');
    await expect(overlay).toBeVisible();
    await expect(page.locator('.encryption-badge-info')).toBeVisible();
    await expect.poll(centerOffset).toBeLessThan(2);

    await page.keyboard.press('Escape');
    await expect(card).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.popup-group-call')).toBeVisible();
    await expect.poll(async() => (await card.boundingBox())!.y).toBeCloseTo(pill.y, 0);
    await expect(overlay).toBeHidden();

    await card.click();
    await expect(card).toHaveAttribute('aria-expanded', 'true');
    await overlay.click({position: {x: 10, y: 10}});
    await expect(card).toHaveAttribute('aria-expanded', 'false');
  });

  for(const dir of ['ltr', 'rtl'] as const) test(`the encryption key's pill sits over the participants' column of a wide panel (${dir})`, async({page}) => {
    await preparePopupSandbox(page, false);
    await page.evaluate((dir) => window.popupSandbox.setDirection(dir), dir);
    expect(await openStory(page, 'call/conference')).toBeNull();
    await page.locator('.group-call-header .btn-icon[aria-label="Enter full screen"]').first().click();
    const panel = page.locator('.group-call');
    await expect(panel).toHaveClass(/is-big-layout/);
    await expect(panel).toHaveClass(/is-right-column-shown/);
    const card = page.locator('.encryption-badge-card');
    const column = page.locator('.group-call > .popup-body');
    const settled = async() => {
      const before = (await card.boundingBox())!;
      await page.waitForTimeout(100);
      const after = (await card.boundingBox())!;
      return before.x === after.x && before.y === after.y && before.width === after.width;
    };
    const centre = (box: {x: number, y: number, width: number, height: number}) => ({
      x: box.x + box.width / 2,
      y: box.y + box.height / 2
    });
    const expectOverColumn = async() => {
      await expect.poll(settled).toBe(true);
      const [pill, columnBox, header, firstRow, stage] = await Promise.all([
        card.boundingBox(),
        column.boundingBox(),
        column.locator('> .group-call-header').boundingBox(),
        column.locator('.group-call-participant').first().boundingBox(),
        page.locator('.group-call-stage').boundingBox()
      ]);
      if(!pill || !columnBox || !header || !firstRow || !stage) throw new Error('Missing bounding box');
      expect(pill.x).toBeGreaterThanOrEqual(columnBox.x);
      expect(pill.x + pill.width).toBeLessThanOrEqual(columnBox.x + columnBox.width);
      expect(Math.abs(centre(pill).x - centre(columnBox).x)).toBeLessThan(1);
      expect(pill.y).toBeGreaterThanOrEqual(header.y + header.height);
      expect(pill.y + pill.height).toBeLessThanOrEqual(firstRow.y);
      expect(stage.y).toBeLessThan(pill.y);
    };
    await expectOverColumn();
    const layout = () => card.evaluate((element: HTMLElement) => [element.offsetLeft, element.offsetTop]);
    const columnLayout = await layout();

    await card.click();
    await expect(card).toHaveAttribute('aria-expanded', 'true');
    await expect(card).not.toHaveClass(/is-morphing/);
    const [open, panelBox] = await Promise.all([card.boundingBox(), panel.boundingBox()]);
    if(!open || !panelBox) throw new Error('Missing bounding box');
    expect(Math.abs(centre(open).x - centre(panelBox).x)).toBeLessThan(1);
    expect(Math.abs(centre(open).y - centre(panelBox).y)).toBeLessThan(2);

    await page.evaluate(() => {
      const track = document.querySelector('.encryption-badge-track')!;
      track.querySelector('.encryption-badge-card')!.addEventListener('click', () => setTimeout(() => {
        (window as any).groupCallTestTransitions = track.getAnimations()
        .filter((animation) => animation instanceof CSSTransition)
        .map((animation) => (animation as CSSTransition).transitionProperty);
      }), {once: true});
    });
    await card.click();
    await expect(card).toHaveAttribute('aria-expanded', 'false');
    expect(await page.waitForFunction(() => (window as any).groupCallTestTransitions).then((handle) => handle.jsonValue())).toEqual([]);
    await expectOverColumn();

    const header = panel.locator('> .group-call-header');
    const expectInHeader = async() => {
      await expect.poll(settled).toBe(true);
      const [pill, panelNow, stage, title, button] = await Promise.all([
        card.boundingBox(),
        panel.boundingBox(),
        page.locator('.group-call-stage').boundingBox(),
        header.locator('.group-call-header-info').boundingBox(),
        header.locator('.btn-icon[aria-label="Show participants"]').boundingBox()
      ]);
      if(!pill || !panelNow || !stage || !title || !button) throw new Error('Missing bounding box');
      expect(Math.abs(centre(pill).y - (panelNow.y + stage.y) / 2)).toBeLessThan(.5);
      const [beforeButton, afterTitle] = dir === 'ltr' ?
        [button.x - (pill.x + pill.width), pill.x - (title.x + title.width)] :
        [pill.x - (button.x + button.width), title.x - (pill.x + pill.width)];
      expect(beforeButton).toBeGreaterThanOrEqual(0);
      expect(beforeButton).toBeLessThanOrEqual(8);
      expect(afterTitle).toBeGreaterThanOrEqual(0);
      expect(title.width).toBeGreaterThanOrEqual(60);
    };

    await page.locator('.popup-body .btn-icon[aria-label="Hide participants"]').click();
    await expect(panel).not.toHaveClass(/is-right-column-shown/);
    await expectInHeader();
    expect(await layout()).toEqual(columnLayout);

    await page.locator('.btn-icon[aria-label="Show participants"]').click();
    await expect(panel).toHaveClass(/is-right-column-shown/);
    await expectOverColumn();

    await page.locator('.popup-body .btn-icon[aria-label="Hide participants"]').click();
    await expect(panel).not.toHaveClass(/is-right-column-shown/);
    await header.locator('.btn-icon[aria-label="Exit full screen"]').click();
    await expect(panel).not.toHaveClass(/is-full-screen/);
    await page.setViewportSize({width: 480, height: 600});
    await header.locator('.btn-icon[aria-label="Enter full screen"]').click();
    await expect(panel).toHaveClass(/is-big-layout/);
    await expectInHeader();
  });

  test('a pressed pill opens into the card without growing in the last frame', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'call/conference')).toBeNull();
    const card = page.locator('.encryption-badge-card');
    await expect.poll(async() => {
      const before = (await card.boundingBox())!;
      await page.waitForTimeout(100);
      const after = (await card.boundingBox())!;
      return before.x === after.x && before.y === after.y;
    }).toBe(true);

    await page.evaluate(() => {
      document.querySelector('.encryption-badge-card')!.addEventListener('click', () => setTimeout(() => {
        (window as any).groupCallTestAnimations = document.getAnimations();
        (window as any).groupCallTestAnimations.forEach((animation: Animation) => animation.pause());
      }), {once: true});
    });
    const box = (await card.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect.poll(() => card.evaluate((element) => getComputedStyle(element).scale)).toBe('0.97');
    await page.mouse.up();
    await page.waitForFunction(() => (window as any).groupCallTestAnimations);

    const surfaceAt = (time: number) => page.evaluate((time) => {
      (window as any).groupCallTestAnimations.forEach((animation: Animation) => animation.currentTime = time);
      const card = document.querySelector('.encryption-badge-card')!;
      const topLeft = card.querySelector('.encryption-badge-surface-tl')!.getBoundingClientRect();
      const bottomRight = card.querySelector('.encryption-badge-surface-br')!.getBoundingClientRect();
      return {width: bottomRight.right - topLeft.left, height: bottomRight.bottom - topLeft.top};
    }, time);

    const first = await surfaceAt(0);
    expect(first.width).toBeCloseTo(box.width * .97, 0);
    expect(first.height).toBeCloseTo(box.height * .97, 0);

    const last = await surfaceAt(449);
    // finish(), not play(): a finished animation played again starts over
    await page.evaluate(() => (window as any).groupCallTestAnimations.forEach((animation: Animation) => animation.finish()));
    await expect(card).not.toHaveClass(/is-morphing/);
    const open = (await card.boundingBox())!;
    expect(last.width).toBeCloseTo(open.width, 0);
    expect(last.height).toBeCloseTo(open.height, 0);
  });

  test('full screen shows the video chat, with a popup opened from it on top', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'call/groupCallVideos')).toBeNull();

    await page.locator('.group-call-header .btn-icon[aria-label="Enter full screen"]').first().click();
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement?.classList.contains('group-call'))).toBe(true);
    await expect(page.locator('.popup-group-call')).toBeVisible();
    await expect(page.locator('.group-call')).toHaveClass(/is-full-screen/);

    await page.mouse.move(300, 300);
    await page.mouse.move(320, 320);
    await page.locator('.group-call-buttons').getByRole('button', {name: 'Settings', exact: true}).click();
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement?.querySelector('.call-settings-popup'))).toBe(true);
    await expect(page.locator('.call-settings-popup')).toBeVisible();
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('.call-settings-popup .popup-body')!).position)).toBe('static');
    expect(await page.evaluate(() => !!document.fullscreenElement?.classList.contains('group-call'))).toBe(true);
  });

  test('the call\'s buttons carry their names under them, and drop the words over the video', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'call/groupCallVideos')).toBeNull();

    const toolbar = page.locator('.group-call-buttons');
    const names = ['Camera', 'Screen', 'Unmute', 'Settings', 'Leave'];
    await expect(toolbar.locator('.call-button-text')).toHaveText(names);
    await page.locator('.group-call').evaluate(async(element) => {
      await Promise.all(element.getAnimations().map((animation) => animation.finished));
    });
    for(const name of names) {
      const button = toolbar.getByRole('button', {name, exact: true});
      const label = toolbar.locator('.call-button-text', {hasText: new RegExp(`^${name}$`)});
      const [buttonBox, labelBox] = await Promise.all([button.boundingBox(), label.boundingBox()]);
      if(!buttonBox || !labelBox) throw new Error('Missing bounding box');
      expect(labelBox.y).toBeGreaterThanOrEqual(buttonBox.y + buttonBox.height);
      expect(Math.abs((labelBox.x + labelBox.width / 2) - (buttonBox.x + buttonBox.width / 2))).toBeLessThan(1);
    }

    await page.locator('.group-call-header .btn-icon[aria-label="Enter full screen"]').first().click();
    await expect(page.locator('.group-call')).toHaveClass(/is-big-layout/);
    await expect(toolbar.locator('.call-button-text').first()).toBeHidden();
    for(const name of names) {
      await expect(toolbar.getByRole('button', {name, exact: true})).toHaveCount(1);
    }
  });
});
