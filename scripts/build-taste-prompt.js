#!/usr/bin/env node
/**
 * Build a focused AI prompt from extracted Netease data.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, '../USER/netease-taste-data.json');
const OUT_PATH = path.join(__dirname, '../USER/netease-taste-prompt-v2.md');

const data = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));

// Filter out non-music playlists
const NON_MUSIC = new Set([
  'VOA慢速英语听力合集', '电影经典台词对白，英语口语练习。', 'BBC纪录片泛听',
  'BBC纪录片英国史', '优雅英式英语朗读', '京韵大鼓-骆玉笙', '京剧', '昆曲'
]);

const musicPLs = data.playlists.filter(p => !NON_MUSIC.has(p.name));
const musicTracks = musicPLs.reduce((s, p) => s + p.trackCount, 0);
const skipArtists = new Set(['英语听力', '群星', 'Various Artists', '骆玉笙', 'Samuel L. Jackson']);

let prompt = '你是一个音乐口味分析师。请根据以下网易云音乐账号「情绪肇事逃逸」的数据，生成完整的音乐口味档案（简体中文）。\n\n';

prompt += '## 歌单总览 (' + musicPLs.length + '个歌单, ~' + musicTracks + '首音乐)\n\n';
for (const pl of musicPLs) {
  prompt += '- ' + pl.name + ': ' + pl.trackCount + '首\n';
}

prompt += '\n## Top艺人（跨歌单采样统计，已完成去重）\n';
const top50 = data.topArtists.filter(a => !skipArtists.has(a.name)).slice(0, 50);
for (const {name, count} of top50) {
  prompt += '- ' + name + ': ' + count + '首（采样）\n';
}

prompt += '\n## 重要信号\n';
prompt += '- 「伍佰&China Blue精选集」59首 + 2022年度歌单10首里有5首伍佰 → 伍佰是最重要的华语摇滚艺人\n';
prompt += '- 「粤语」歌单377首，陈奕迅占92首 → 陈奕迅是粤语歌核心\n';
prompt += '- 「眉目如画」137首，张国荣占136首 → 张国荣超级粉丝\n';
prompt += '- 「♡」208首，大量lo-fi hip hop/chill beats（Rook1e, Jsan, Elijah Who, Tomppabeats等）\n';
prompt += '- 「我是Plan B」10首全是Hotel Books（spoken word emo）\n';
prompt += '- 「我是选项E」7首，5首是別野加奈（日本独立/emo）\n';
prompt += '- 「rap」歌单951首，Kanye West(48首), Eminem(45首), 2Pac(31首), Drake(28首), Kendrick Lamar(21首)\n';
prompt += '- 「华语rap」376首，安全着陆(20首), 直火帮(10首), 法老(8首), Higher Brothers(5首)\n';
prompt += '- 「欧美流行」1000首，The Weeknd(9), Daniel Caesar(8), Justin Bieber(7)\n';
prompt += '- 「是沉默寡言的小朋友」357首爵士标准曲（Eddie Higgins Trio 11首, Nat King Cole 9首）\n';
prompt += '- 「是暴雨，是雪崩」704首后摇/emo（Godspeed You! Black Emperor 9首, 惘闻6首）\n';
prompt += '- 「是被海浪冲在沙滩上的八爪鱼」38首，BIGBANG 15首 → K-Pop偏好\n';
prompt += '- 「器乐电子」440首 + 「是来不及告别的站台票」154首 → 器乐/新古典（Olafur Arnalds 8首, Goldmund 6首）\n';
prompt += '- 「Old School beat自用」169首 → lo-fi/instrumental hip hop制作参考\n';
prompt += '- 「念念有词丨国产独立音乐念白精选」227首 → 国产独立音乐深度关注\n';

const likesPL = musicPLs.find(p => p.name === '情绪肇事逃逸喜欢的音乐');
if (likesPL) {
  prompt += '- 「情绪肇事逃逸喜欢的音乐」164首 → 官方红心歌曲\n';
}

prompt += '\n## 输出要求\n';
prompt += '生成以下格式的Markdown（简体中文，艺人/歌名保留原文）：\n\n';
prompt += '# My Music Taste\n\n';
prompt += '## Genres I Love\n';
prompt += '- 流派 / 子类描述 (代表艺人)\n\n';
prompt += '## What I Avoid\n';
prompt += '- 明显不听的风格（从缺失推断）\n\n';
prompt += '## Favorite Artists\n';
prompt += '- 艺人名 (简述为什么重要)\n\n';
prompt += '## Favorite Mood-to-Music Mapping\n';
prompt += '- 心情 → 流派/艺人\n\n';
prompt += '## Listening Patterns\n';
prompt += '- 场景/时间段偏好\n\n';
prompt += '直接输出Markdown内容，不要markdown代码块包裹，不要任何解释。';

fs.writeFileSync(OUT_PATH, prompt, 'utf8');
console.log('Prompt built:', prompt.length, 'chars,', prompt.split('\n').length, 'lines');
