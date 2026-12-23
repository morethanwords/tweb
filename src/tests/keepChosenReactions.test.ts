import keepChosenReactions from '@appManagers/utils/reactions/keepChosenReactions';
import {chosenCount, count, fire, heart, like, reactionsOf} from '@/tests/helpers/reactions';
import type {ReactionCount} from '@layer';

const reactions = (results: ReactionCount[], min?: true) => reactionsOf({results, pFlags: min ? {min} : {}});

const previous = reactions([chosenCount(like, 3, 0), count(fire, 1)]);

test('the user\'s own reaction stays chosen through reactions sent the same to everyone', () => {
  expect(keepChosenReactions(previous, reactions([count(like, 4), count(fire, 2)], true)).results).toEqual([
    chosenCount(like, 4, 0),
    count(fire, 2)
  ]);
});

test('one no longer on the message is gone, and a new one is not the user\'s', () => {
  expect(keepChosenReactions(previous, reactions([count(fire, 1), count(heart, 1)], true)).results).toEqual([
    count(fire, 1),
    count(heart, 1)
  ]);
});

test('reactions sent for the user say which are theirs themselves', () => {
  const next = reactions([count(like, 2)]);
  expect(keepChosenReactions(previous, next)).toBe(next);
});
