import {PollResults} from '@layer';

export function roundPercents(percents: number[]): number[] {
  const base = percents.map(Math.floor);

  const remainders = percents.map((p, i) => ({
    index: i,
    remainder: p - base[i]
  }));

  const sum = base.reduce((a, b) => a + b, 0);
  const diff = 100 - sum;

  remainders.sort((a, b) => {
    if(a.remainder === b.remainder) return base[b.index] - base[a.index];
    return b.remainder - a.remainder;
  });

  const mxI = Math.min(diff, remainders.length);

  for(let i = 0; i < mxI; i++) {
    base[remainders[i].index]++;
  }

  return base;
}

export const getRoundedPercentsFromResults = (pollResults?: PollResults) => {
  const results = pollResults?.results;
  if(!results) return [];

  const sumVotes = results.reduce((acc, r) => acc + (r.voters ?? 0), 0);
  const maxVotes = results.reduce((acc, r) => Math.max(acc, r.voters ?? 0), 0);
  // a share of the people who voted (a multiple-choice poll's choices add up to more than that),
  // the way tdesktop counts it; counts and total that disagree fall back to the sum of the counts
  const totalVotes = pollResults.total_voters >= maxVotes && pollResults.total_voters || sumVotes;
  if(!totalVotes) return new Array(results.length).fill(0);

  // (the digits float arithmetic adds are cut off: equal shares stay equal and whole ones whole)
  const percents = results.map(r => Math.round((r.voters ?? 0) * 100 / totalVotes * 1e9) / 1e9);
  // only the shares of counts that make up the total are brought to 100 (single choice); overlapping ones (multiple
  // choice) and counts that have not reached the total are rounded down each on its own
  return sumVotes === totalVotes ? roundPercents(percents) : percents.map(Math.floor);
}
