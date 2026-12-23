// A small song of our own, written for this app: what the stages show before there is a library, and what
// the tests and the pictures in the README use. It passes `kotone check` like any other song.
import type { Song } from "../../../vendor/kotone/core/types.ts";

export const DEMO: Song = {
  version: 1,
  id: "yoake-no-tayori",
  title: "夜明けの便り",
  titleReading: "よあけのたより",
  artist: "三景",
  source: "本应用的示例，歌词与标注均为原创",
  lines: [
    {
      id: "L01", time: 2, ja: "夜の終わりに君を待つ", zh: "在夜的尽头等你",
      tokens: [
        { text: "夜", reading: "よる", pos: "noun", gloss: "夜晚", jlpt: "N5" },
        { text: "の", pos: "particle", gloss: "的" },
        { text: "終わり", reading: "おわり", pos: "noun", gloss: "尽头", jlpt: "N4" },
        { text: "に", pos: "particle", gloss: "在" },
        { text: "君", reading: "きみ", pos: "pronoun", gloss: "你", jlpt: "N3" },
        { text: "を", pos: "particle", gloss: "（宾语）" },
        { text: "待つ", reading: "まつ", pos: "verb", gloss: "等待", jlpt: "N5", lemma: { text: "待つ", reading: "まつ", class: "godan" }, steps: [] },
      ],
      chunks: [
        { ja: "夜の終わりに", zh: "在夜的尽头", role: "时间", note: "「終わり」是动词「終わる」变来的名词，指结束的那一刻。" },
        { ja: "君を待つ", zh: "等你", role: "谓语", note: "等的对象用「を」标出，和中文“等你”的语序相反。" },
      ],
      grammar: [{ id: "particle-ni-time", ja: "に", note: "说明等在什么时候：夜将尽时。" }],
    },
    {
      id: "L02", time: 7.2, ja: "青い窓に星が降る", zh: "星星落在蓝色的窗上",
      tokens: [
        { text: "青い", reading: "あおい", pos: "i-adj", gloss: "蓝色的", jlpt: "N5", lemma: { text: "青い", reading: "あおい", class: "i-adj" }, steps: [] },
        { text: "窓", reading: "まど", pos: "noun", gloss: "窗", jlpt: "N5" },
        { text: "に", pos: "particle", gloss: "在……上" },
        { text: "星", reading: "ほし", pos: "noun", gloss: "星星", jlpt: "N4" },
        { text: "が", pos: "particle", gloss: "（主语）" },
        { text: "降る", reading: "ふる", pos: "verb", gloss: "落下", jlpt: "N5", lemma: { text: "降る", reading: "ふる", class: "godan" }, steps: [] },
      ],
      chunks: [
        { ja: "青い窓に", zh: "蓝色的窗上", role: "地点" },
        { ja: "星が降る", zh: "星星落在", role: "主语＋谓语", note: "「降る」本来说雨和雪，这里让星星也像雨一样落下来。" },
      ],
      grammar: [{ id: "particle-ga", ja: "が", note: "落下来的是星星。" }],
    },
    {
      id: "L03", time: 12.6, ja: "言葉にできない想いを", zh: "把说不出口的思念",
      tokens: [
        { text: "言葉", reading: "ことば", pos: "noun", gloss: "话语", jlpt: "N4" },
        { text: "に", pos: "particle", gloss: "成为" },
        { text: "できない", pos: "verb", gloss: "不能", jlpt: "N5", lemma: { text: "できる", class: "ichidan" }, steps: ["Nai"] },
        { text: "想い", reading: "おもい", pos: "noun", gloss: "思念", jlpt: "N3" },
        { text: "を", pos: "particle", gloss: "把" },
      ],
      chunks: [
        { ja: "言葉にできない", zh: "说不出口的", role: "定语", note: "整句修饰后面的「想い」：变不成话语的。" },
        { ja: "想いを", zh: "把", role: "宾语", note: "动词在下一句：描いてみた。" },
      ],
    },
    {
      id: "L04", time: 17.4, ja: "小さな紙に描いてみた", zh: "试着画在小小的纸上",
      tokens: [
        { text: "小さな", reading: "ちいさな", pos: "adnominal", gloss: "小小的", jlpt: "N4" },
        { text: "紙", reading: "かみ", pos: "noun", gloss: "纸", jlpt: "N5" },
        { text: "に", pos: "particle", gloss: "在……上" },
        { text: "描いて", reading: "えがいて", pos: "verb", gloss: "描绘", jlpt: "N3", lemma: { text: "描く", reading: "えがく", class: "godan" }, steps: ["Te"] },
        { text: "みた", pos: "verb", gloss: "试了试", jlpt: "N4", lemma: { text: "みる", class: "ichidan" }, steps: ["Ta"] },
      ],
      chunks: [
        { ja: "小さな紙に", zh: "小小的纸上", role: "地点" },
        { ja: "描いてみた", zh: "试着画在", role: "谓语", note: "「てみる」是“试着做做看”。" },
      ],
    },
    {
      id: "L05", time: 23, ja: "走り出した風の中で", zh: "在奔跑起来的风里",
      tokens: [
        { text: "走り出した", reading: "はしりだした", pos: "verb", gloss: "跑了起来", jlpt: "N3", lemma: { text: "走り出す", reading: "はしりだす", class: "godan" }, steps: ["Ta"] },
        { text: "風", reading: "かぜ", pos: "noun", gloss: "风", jlpt: "N5" },
        { text: "の", pos: "particle", gloss: "的" },
        { text: "中", reading: "なか", pos: "noun", gloss: "里面", jlpt: "N5" },
        { text: "で", pos: "particle", gloss: "在" },
      ],
      chunks: [
        { ja: "走り出した", zh: "奔跑起来的", role: "定语", note: "「～出す」接在动词后，表示动作突然开始。" },
        { ja: "風の中で", zh: "风里", role: "地点" },
      ],
    },
    {
      id: "L06", time: 28.2, ja: "声がまだ聞こえている", zh: "还听得见那个声音",
      tokens: [
        { text: "声", reading: "こえ", pos: "noun", gloss: "声音", jlpt: "N4" },
        { text: "が", pos: "particle", gloss: "（主语）" },
        { text: "まだ", pos: "adverb", gloss: "还", jlpt: "N5" },
        { text: "聞こえている", reading: "きこえている", pos: "verb", gloss: "一直听得见", jlpt: "N4", lemma: { text: "聞こえる", reading: "きこえる", class: "ichidan" }, steps: ["TeIru"] },
      ],
      chunks: [
        { ja: "声が", zh: "声音", role: "主语" },
        { ja: "まだ聞こえている", zh: "还听得见", role: "谓语", note: "「聞こえる」是声音自己传来，不是有意去听的「聞く」。" },
      ],
    },
    {
      id: "L07", time: 33.8, ja: "遠い海を渡って", zh: "渡过遥远的海",
      tokens: [
        { text: "遠い", reading: "とおい", pos: "i-adj", gloss: "遥远的", jlpt: "N5", lemma: { text: "遠い", reading: "とおい", class: "i-adj" }, steps: [] },
        { text: "海", reading: "うみ", pos: "noun", gloss: "海", jlpt: "N5" },
        { text: "を", pos: "particle", gloss: "（经过）" },
        { text: "渡って", reading: "わたって", pos: "verb", gloss: "渡过", jlpt: "N4", lemma: { text: "渡る", reading: "わたる", class: "godan" }, steps: ["Te"] },
      ],
      chunks: [
        { ja: "遠い海を", zh: "遥远的海", role: "经过的场所" },
        { ja: "渡って", zh: "渡过", role: "谓语", note: "て形停在这里，把话接到下一句。" },
      ],
      grammar: [{ id: "particle-wo-path", ja: "を", note: "海是渡过去的地方，不是动作的对象。" }],
    },
    {
      id: "L08", time: 38.6, ja: "朝が君に届くように", zh: "愿清晨能抵达你身边",
      tokens: [
        { text: "朝", reading: "あさ", pos: "noun", gloss: "清晨", jlpt: "N5" },
        { text: "が", pos: "particle", gloss: "（主语）" },
        { text: "君", reading: "きみ", pos: "pronoun", gloss: "你", jlpt: "N3" },
        { text: "に", pos: "particle", gloss: "到" },
        { text: "届く", reading: "とどく", pos: "verb", gloss: "抵达", jlpt: "N3", lemma: { text: "届く", reading: "とどく", class: "godan" }, steps: [] },
        { text: "ように", pos: "aux", gloss: "但愿", lemma: { text: "よう", class: "na-adj" }, steps: ["Adverbial"] },
      ],
      chunks: [
        { ja: "朝が", zh: "清晨", role: "主语" },
        { ja: "君に届くように", zh: "抵达你身边", role: "谓语", note: "句尾的「ように」是愿望：但愿如此。" },
      ],
    },
  ],
};
export const DEMO_LENGTH = 46;
