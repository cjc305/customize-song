// 曲風清單：key 要和 worker/worker.py 的 GENRES、docs/index.html 的選項一致
export const GENRE_ZH = {
  ballad: "抒情", pop: "流行", acoustic: "木吉他", ukulele: "烏克麗麗", piano: "鋼琴",
  folk: "民謠", rnb: "R&B", citypop: "City Pop", lofi: "Lo-fi", jazz: "爵士",
  bossa: "巴薩諾瓦", country: "鄉村", reggae: "雷鬼", latin: "拉丁", rock: "搖滾",
  punk: "龐克", blues: "藍調", hiphop: "嘻哈", edm: "電子", kpop: "韓流",
  anime: "動漫主題曲", chinese: "中國風", orchestral: "史詩管弦", kids: "童謠",
};
export const GENRES = Object.keys(GENRE_ZH);
