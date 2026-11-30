// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { buildRow, orderRows } from '../src/scripts/bedrock-view-model.mjs';
import { retentionNotice } from '../src/scripts/model-policy.mjs';
const read=name=>JSON.parse(readFileSync(new URL(`../data/${name}.json`,import.meta.url),'utf8'));
const regionNotes=read('region-notes');
const models=read('models'),profiles=read('profiles'),prices=read('prices'),mantle=read('mantle'),policies=read('model-policies');
const modelId='moonshotai.kimi-k3';
it('shows Kimi K3 as Global-only in Tokyo with sourced prices and release date',()=>{
  const row=buildRow({modelId,model:models[modelId],profiles,prices,mantle,region:'ap-northeast-1',overrides:{}});
  expect(row.inRegion).toBe(false);
  expect(row.geo).toHaveLength(0);
  expect(row.global.profileId).toBe('global.moonshotai.kimi-k3');
  // 画面 (In-Region のセルの下段) が使う接続先ごとの判定: 東京の In-Region は Mantle でも使えない
  expect(row.endpoints.inRegion.mantle).toBe(false);
  // 日時の値は取り直しや補正で変わるので固定しない。日時として読めることだけ確かめる
  expect(Number.isFinite(Date.parse(models[modelId].releasedAt))).toBe(true);
  // 価格表では Kimi K3 の SKU は bedrock-mantle 用しか無いので、単価は mantle の下に入る
  const tokyo=prices.byModel[modelId]?.['ap-northeast-1'];
  expect(tokyo?.global ?? tokyo?.mantle?.global).toMatchObject({input:expect.any(Number),output:expect.any(Number)});
  expect(retentionNotice(modelId,policies)).toBeNull();
});
it('uses the API US Geo destinations and newest ordering',()=>{
  // 推論先の一覧は取り直しで変わるので固定しない。API の推論先がそのまま行に出て、どれも対象リージョンであること
  const usRow=buildRow({modelId,model:models[modelId],profiles,prices,mantle,region:'us-east-1',overrides:{}});
  const us=usRow.geo.find(entry=>entry.profileId==='us.moonshotai.kimi-k3');
  expect(us.destinations.length).toBeGreaterThan(0);
  expect(us.destinations).toEqual([...profiles['us.moonshotai.kimi-k3'].sources['us-east-1']].sort());
  for (const code of us.destinations) expect(regionNotes[code]).toBeDefined();
  // 新しいモデルが増えると先頭は入れ替わるので、並び全体が日時の降順で、
  // Kimi K3 の前には新しいか同時のもの、後ろには古いか同時のものだけが並ぶことを確かめる
  const rows=Object.entries(models).map(([modelId,model])=>({...model,modelId}));
  const ordered=orderRows(rows,{sort:'newest'});
  const dates=ordered.map(row=>Date.parse(row.releasedAt)).filter(Number.isFinite);
  for (let i=1;i<dates.length;i++) expect(dates[i]).toBeLessThanOrEqual(dates[i-1]);
  const kimiAt=ordered.findIndex(row=>row.modelId===modelId);
  const kimiDate=Date.parse(models[modelId].releasedAt);
  expect(ordered.slice(0,kimiAt).every(row=>Date.parse(row.releasedAt)>=kimiDate)).toBe(true);
  expect(ordered.slice(kimiAt+1).every(row=>!(Date.parse(row.releasedAt)>kimiDate))).toBe(true);
});
