/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {FullMid} from '@appManagers/utils/messages/fullMid';

export class OwnedStoreKeys {
  private keys: Promise<Set<FullMid>>;
  private keysFor: PeerId;

  constructor(
    private getAllKeys: () => Promise<IDBValidKey[]>,
    private reserved: string[],
    private orNone = false
  ) {}

  public get(userId: PeerId, strict?: boolean) {
    if(this.keysFor !== userId) this.keys = undefined;
    this.keysFor = userId;
    const keys = this.keys ?? this.hold(this.getAllKeys().then(
      (keys) => new Set(keys.filter((key) => !this.reserved.includes(key as string)) as FullMid[])
    ));
    return this.orNone && !strict ? keys.catch(() => new Set<FullMid>()) : keys;
  }

  private hold(keys: Promise<Set<FullMid>>) {
    this.keys = keys;
    keys.catch(() => {
      if(this.keys === keys) this.keys = undefined;
    });
    return keys;
  }

  public forget() {
    this.keys = undefined;
  }

  public drop(keys: FullMid[]) {
    if(!keys.length || !this.keys) return;
    this.hold(this.keys.then((known) => {
      keys.forEach((key) => known.delete(key));
      return known;
    }));
  }
}

type UnsettledWriteKind = 'addition' | 'deletion' | 'all';
type UnsettledWrite = {operation: () => Promise<unknown>, userId: PeerId, kind: UnsettledWriteKind};

export class UnsettledWrites {
  private writes: UnsettledWrite[] = [];

  constructor(private max: number) {}

  public get length() {
    return this.writes.length;
  }

  public add(operation: () => Promise<unknown>, userId: PeerId, kind: UnsettledWriteKind = 'deletion') {
    if(kind === 'all') this.writes.length = 0;
    this.writes.push({operation, userId, kind});
  }

  public dropLast() {
    this.writes.pop();
  }

  public trim() {
    while(this.writes.length > this.max) this.writes.splice(this.writes[0].kind === 'all' ? 1 : 0, 1);
  }

  public async write(options: {
    userId: PeerId,
    currentUser: PeerId,
    operation: () => Promise<unknown>,
    takes?: 'deletion' | 'all',
    settle: (userId: PeerId) => Promise<boolean>,
    drain: (userId: PeerId) => Promise<boolean>
  }) {
    const {userId, takes} = options;
    if(userId !== options.currentUser) return false;
    this.add(options.operation, userId, takes ?? 'addition');
    if(await options.settle(userId)) {
      return await options.drain(userId);
    } else if(takes) {
      this.trim();
    } else {
      this.dropLast();
    }

    return false;
  }

  public async run(userId: PeerId) {
    for(let write: UnsettledWrite; (write = this.writes[0]);) {
      if(write.userId === userId) {
        try {
          await write.operation();
        } catch(error) {
          if(write.kind !== 'addition') {
            this.writes = this.writes.filter((write) => write.kind !== 'addition');
            this.trim();
            return false;
          }
        }
      }

      this.writes.shift();
    }

    return true;
  }
}
