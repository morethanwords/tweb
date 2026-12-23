import {PollResults} from '@layer';
import {getRoundedPercentsFromResults} from '@components/chat/bubbleParts/pollMessageContent/roundPercents';

function results(total: number, voters: number[]): PollResults {
  return {
    _: 'pollResults',
    total_voters: total,
    results: voters.map((v) => ({_: 'pollAnswerVoters', option: new Uint8Array([1]), voters: v}))
  } as PollResults;
}

describe('getRoundedPercentsFromResults', () => {
  it('keeps tied single-choice options equal', () => {
    expect(getRoundedPercentsFromResults(results(12, [2, 5, 5]))).toEqual([16, 42, 42]);
  });

  it('splits a single-choice poll to 100 in total', () => {
    expect(getRoundedPercentsFromResults(results(3, [1, 1, 1]))).toEqual([34, 33, 33]);
  });

  it('counts a multiple-choice poll against the voters, not the sum of choices', () => {
    expect(getRoundedPercentsFromResults(results(2, [2, 2]))).toEqual([100, 100]);
    expect(getRoundedPercentsFromResults(results(4, [4, 2, 1]))).toEqual([100, 50, 25]);
  });

  it('keeps exact shares and ignores a total the counts disagree with', () => {
    expect(getRoundedPercentsFromResults(results(100, [100, 29]))).toEqual([100, 29]);
    expect(getRoundedPercentsFromResults(results(2, [3, 1]))).toEqual([75, 25]);
  });

  it('rounds equal shares of a multiple-choice poll equally', () => {
    expect(getRoundedPercentsFromResults(results(53, [9, 9, 36]))).toEqual([16, 16, 67]);
  });

  it('does not hand out percents the counts have not reached', () => {
    expect(getRoundedPercentsFromResults(results(10, [4, 0]))).toEqual([40, 0]);
  });

  it('falls back to the sum of votes when the total is missing', () => {
    expect(getRoundedPercentsFromResults(results(undefined, [1, 1]))).toEqual([50, 50]);
  });
});
