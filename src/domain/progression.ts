import { MAX_RANK, RANK_TITLES, REWARDS, XP_PER_RANK } from './constants';
import type { Currency, Reward, Verdict } from './types';

function sum(rewards: Reward[], currency: Currency): number {
  return rewards.reduce((t, r) => (r.currency === currency ? t + r.amount : t), 0);
}

export const totalXp = (rewards: Reward[]): number => sum(rewards, 'xp');
export const francBalance = (rewards: Reward[]): number => sum(rewards, 'francs');
export const parcelCount = (rewards: Reward[]): number => sum(rewards, 'parcel');

/** Total XP at which `rank` starts. */
export function xpToReachRank(rank: number): number {
  return (XP_PER_RANK * rank * (rank - 1)) / 2;
}

export function rankForXp(xp: number): {
  rank: number;
  title: string;
  xpIntoRank: number;
  xpForNext: number;
} {
  let rank = 1;
  while (rank < MAX_RANK && xp >= xpToReachRank(rank + 1)) rank++;
  return {
    rank,
    title: RANK_TITLES[rank - 1] ?? '',
    xpIntoRank: xp - xpToReachRank(rank),
    xpForNext: rank >= MAX_RANK ? 0 : XP_PER_RANK * rank,
  };
}

export function answerReward(verdict: Verdict): { xp: number; francs: number } {
  const r =
    verdict === 'correct'
      ? REWARDS.answerCorrect
      : verdict === 'minor'
        ? REWARDS.answerMinor
        : REWARDS.answerWrong;
  return { xp: r.xp, francs: r.francs };
}
