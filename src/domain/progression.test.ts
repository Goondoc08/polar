import { makeReward } from '../test/factories';
import { MAX_RANK, RANK_TITLES, REWARDS, XP_PER_RANK } from './constants';
import { answerReward, francBalance, parcelCount, rankForXp, totalXp, xpToReachRank } from './progression';

describe('currency sums', () => {
  const rewards = [
    makeReward({ currency: 'xp', amount: 10 }),
    makeReward({ currency: 'xp', amount: 5 }),
    makeReward({ currency: 'francs', amount: 100 }),
    makeReward({ currency: 'francs', amount: -30, reason: 'purchase' }),
    makeReward({ currency: 'parcel', amount: 2 }),
    makeReward({ currency: 'parcel', amount: -1, reason: 'parcel_opened' }),
  ];
  it('sums by currency', () => {
    expect(totalXp(rewards)).toBe(15);
    expect(francBalance(rewards)).toBe(70);
    expect(parcelCount(rewards)).toBe(1);
    expect(totalXp([])).toBe(0);
  });
});

describe('ranks', () => {
  it('rank thresholds', () => {
    expect(xpToReachRank(1)).toBe(0);
    expect(xpToReachRank(2)).toBe(125);
    expect(xpToReachRank(3)).toBe(375);
    expect(xpToReachRank(20)).toBe(23750);
  });
  it('rankForXp at boundaries', () => {
    expect(rankForXp(0)).toEqual({ rank: 1, title: RANK_TITLES[0], xpIntoRank: 0, xpForNext: XP_PER_RANK });
    expect(rankForXp(124).rank).toBe(1);
    const r2 = rankForXp(125);
    expect(r2.rank).toBe(2);
    expect(r2.xpIntoRank).toBe(0);
    expect(r2.xpForNext).toBe(250);
    expect(rankForXp(200).xpIntoRank).toBe(75);
  });
  it('23,750 XP is rank 20 and it caps there', () => {
    const r = rankForXp(23750);
    expect(r.rank).toBe(20);
    expect(r.title).toBe(RANK_TITLES[19]);
    expect(r.xpForNext).toBe(0);
    expect(rankForXp(23749).rank).toBe(19);
    const over = rankForXp(1_000_000);
    expect(over.rank).toBe(MAX_RANK);
    expect(over.xpIntoRank).toBe(1_000_000 - 23750);
  });
});

describe('answerReward', () => {
  it('maps verdicts to REWARDS', () => {
    expect(answerReward('correct')).toEqual({ xp: REWARDS.answerCorrect.xp, francs: REWARDS.answerCorrect.francs });
    expect(answerReward('minor').xp).toBe(REWARDS.answerMinor.xp);
    expect(answerReward('wrong').xp).toBe(REWARDS.answerWrong.xp);
  });
});
