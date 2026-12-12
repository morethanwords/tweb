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
  // Desktop divides by people who voted because multiple choices can count the same person more than once.
  const totalVotes = pollResults.total_voters >= maxVotes && pollResults.total_voters || sumVotes;
  if(!totalVotes) return new Array(results.length).fill(0);

  // Remove floating-point noise before comparing remainders so mathematically equal shares stay tied.
  const percents = results.map(r => Math.round((r.voters ?? 0) * 100 / totalVotes * 1e9) / 1e9);
  // only the shares of counts that make up the total are brought to 100 (single choice); overlapping ones (multiple
  // choice) and counts that have not reached the total are rounded down each on its own
  return sumVotes === totalVotes ? roundPercents(percents) : percents.map(Math.floor);
}
