import type { PortfolioDetail } from '../types/recommendation-portfolio.ts';
import { SCORE_RANK_DEFINITIONS } from './scoreRank.ts';

// These are provider-generated badge and task labels, never player or song names.
const labels: Record<string, string> = {
  ...Object.fromEntries(SCORE_RANK_DEFINITIONS.map(rank => [rank.zhName, rank.jaName])),
  "稳定达到":"安定目標", "当前 PB":"自己ベスト", "当前":"現在", " 分":"点", "取得":"獲得",
  "待确认":"未確認", "无徽章":"ランクなし", "待游玩":"未プレイ", "已达成":"達成済み",
  "未通关":"未クリア", "已通关":"クリア済み", "已全连":"フルコンボ済み", "已全良":"全良済み",
  "全连":"フルコンボ", "通关":"クリア", "基础探索":"基礎練習", "专项练习":"集中練習",
  "练习":"練習 ", "高速处理":"高速処理", "爆发":"瞬発力", "节奏":"リズム", "复合":"複合",
  "巩固":"定着", "进阶":"応用", "挑战":"挑戦", "稳定":"安定"
};
const parts = new RegExp(Object.keys(labels).sort((a,b) => b.length - a.length).join('|'), 'gu');

export function portfolioLabel(text: string, locale: string) {
  return locale.startsWith('ja') ? text.replace(parts, word => labels[word]) : text;
}

/** Use the same facts as the frozen card. No inferred score, rank or player population. */
export function portfolioExplanation(detail: PortfolioDetail) {
  const { card } = detail;
  const fmt = (n: number) => n.toLocaleString('ja-JP');
  if ((card.module === 'pb' || card.module === 'flag') && card.target !== null) {
    const gap = card.scoreGap === null ? '' : card.scoreGap === 0 ? '目標に到達しています。' : 'あと' + fmt(card.scoreGap) + '点です。';
    const challenge = card.challenge === null ? '' : '挑戦目標は' + fmt(card.challenge) + '点です。';
    const label = card.module === 'flag' ? portfolioLabel(card.goal, 'ja') + 'の基準' : '自己ベストの目標';
    return label + 'は' + fmt(card.target) + '点です。' + gap + challenge;
  }
  if (card.module === 'specialist') {
    return '譜面の要求値とプレイ記録をもとに「' + portfolioLabel(card.goal, 'ja') + '」を練習課題に選びました。';
  }
  return '現在の記録は「' + portfolioLabel(card.status, 'ja') + '」です。次の目標は「' + portfolioLabel(card.goal, 'ja') + '」です。';
}
