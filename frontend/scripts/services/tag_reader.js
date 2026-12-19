/* 价签识别只读取本地模型和照片，不把用户图片传给服务器 */
var OCR_FOLDER = "libs/ocr/";
var OCR_MAX_EDGE = 1600;
var OCR_MAX_BYTES = 15 * 1024 * 1024;
var OCR_TIMEOUT_MS = 45000;

/* 第一次选图时再加载识别引擎 */
function loadOcrScript(resolve, reject) {
  var script = document.createElement("script");
  script.src = OCR_FOLDER + "tesseract.min.js";
  script.onload = resolve;
  script.onerror = reject;
  document.head.appendChild(script);
}

/* 缩小手机相机的大图，限制识别时的内存占用 */
async function readTagImage(url) {
  var image = new Image();
  image.src = url;
  await image.decode();
  var longest = Math.max(image.width, image.height);
  var scale = Math.min(1, OCR_MAX_EDGE / longest);
  var canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  var context = canvas.getContext("2d");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/* 使用预训练的简体中文模型提取文字，结束后释放工作线程 */
async function recognizeTag(url) {
  var image = await readTagImage(url);
  if (!window.Tesseract) {
    await new Promise(loadOcrScript);
  }
  var folder = new URL(OCR_FOLDER, document.baseURI);
  var worker = await window.Tesseract.createWorker("chi_sim", 1, {
    workerPath: folder.href + "worker.min.js",
    corePath: folder.href + "tesseract-core-lstm.wasm.js",
    langPath: folder.href,
    /* Android 打包时会解压语言包，网页和安装包统一读取原始模型 */
    gzip: false,
    workerBlobURL: false,
    cacheMethod: "none"
  });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: "6" });
    var result = await worker.recognize(image);
    return result.data.text;
  } finally {
    await worker.terminate();
  }
}

/* 包装和单位价使用相同的重量换算，支持千克、克、市斤和小数 */
function tagGrams(value, unit) {
  var factors = { "公斤": 1000, "千克": 1000, kg: 1000, g: 1, "克": 1, "斤": 500 };
  var grams = Number(value) * factors[unit];
  if (Number.isSafeInteger(Math.round(grams * 100)) && grams >= 0.01) {
    return Math.round(grams * 100) / 100;
  }
  return "";
}

/* 包数可写在克重前或后，分别保留单包重量和计价包数，包装单位有冲突时不猜测 */
function tagPackage(text, priceUnit, priceCount) {
  var weights = new Set();
  var pattern = /(?:(\d+)([盒袋包瓶份])?×)?(?:每([盒袋包瓶份]))?(\d+(?:\.\d+)?)(公斤|千克|kg|g|克|斤)(?:\/([盒袋包瓶份]))?(?:×(\d+)([盒袋包瓶份])?)?/g;
  for (var match of text.matchAll(pattern)) {
    var count = Number(match[1] || match[7] || 1);
    if (match[1] && match[7] || !Number.isSafeInteger(count) || count < 1) {
      return "";
    }
    // “2盒×”“每盒”“/盒”“×2盒”中的单位需要彼此一致
    var units = new Set([match[2], match[3], match[6], match[8]]);
    units.delete(undefined);
    if (units.size > 1) {
      return "";
    }
    if (priceUnit) {
      if (units.size && !units.has(priceUnit) || !units.size && (count > 1 || priceCount > 1)) {
        return "";
      }
      if (!Number.isSafeInteger(priceCount) || priceCount < 1) {
        return "";
      }
      count = priceCount;
    }
    weights.add(tagGrams(Number(match[4]) * count, match[5]));
  }
  if (weights.size === 1) {
    return weights.values().next().value;
  }
  return "";
}

/* 把“每盒3元”和“2盒6元”统一为带计价单位的报价，原始规格仍单独解析 */
function formatPackPrice(raw, count, unit, price) {
  if (count === "每") {
    count = "";
  }
  return price + "元/" + count + unit;
}

/* 保留每个报价自己的计价单位，不能把每公斤的会员价套到整盒重量上 */
function tagOffers(text) {
  var offers = [];
  text = text.replace(/(每|\d+)([盒袋包瓶份])[:¥]*(?:共|合计|单价)?(\d+(?:\.\d+)?)元(?!\/)/g, formatPackPrice);
  var seen = new Set();
  var pattern = /(?:(会员专享价|会员价|原价|折扣价|折后价|优惠价|促销价|特价|活动价|现价|总价|售价|合计|实付|金额|价格|单价|¥)[:¥元]*)?(\d+(?:\.\d+)?)(元)?(?:\/(\d+(?:\.\d+)?)?(公斤|千克|kg|斤|克|g|盒|袋|包|瓶|份))?/g;
  for (var match of text.matchAll(pattern)) {
    if (!match[1] && !match[3] && !match[5]) {
      continue;
    }
    var price = Number(match[2]);
    if (!Number.isFinite(price) || price <= 0) {
      continue;
    }
    var unit = match[5] || "";
    var grams = "";
    var packCount = 0;
    if (/^[盒袋包瓶份]$/.test(unit)) {
      packCount = Number(match[4] || 1);
    } else if (unit) {
      grams = tagGrams(match[4] || 1, unit);
    }
    var label = match[1] || "标价";
    var suffix = "";
    if (unit) {
      suffix = "/" + (match[4] || "") + unit;
    }
    var key = price + suffix;
    if (!seen.has(key)) {
      offers.push({ label: label + " " + price + " 元" + suffix, price: price, grams: grams, unit: unit, packCount: packCount });
      seen.add(key);
    }
  }
  return offers;
}

/* 会员资格、赠品归属和多个不同的净重都要由用户确认 */
function parsePriceTag(rawText, market) {
  var text = rawText.normalize("NFKC").toLowerCase().replace(/。/g, ".");
  text = text.replace(/(\d)\s+(?=\d)/g, "$1，").replace(/\s/g, "").replace(/[x*✕]/g, "×");
  var offers = tagOffers(text);
  var gift = /买.{1,5}[赠送]|赠|送[一二三四五六七八九十\d]/.test(text);
  var weightText = text.replace(/\/(?:\d+(?:\.\d+)?)?(?:公斤|千克|kg|斤|克|g)/g, "");
  weightText = weightText.replace(/\/([盒袋包瓶份])[,，]?(\d+)\1装/g, "/$1×$2$1");
  var grams = tagPackage(weightText);
  var result = { price: "", grams: grams, ingredientId: "", offers: offers, hint: "" };
  for (var offer of offers) {
    if (!offer.unit) {
      offer.grams = grams;
    } else if (offer.packCount) {
      offer.grams = tagPackage(weightText, offer.unit, offer.packCount);
    }
    if (gift) {
      offer.grams = "";
    }
  }
  if (offers.length === 1) {
    result.price = offers[0].price;
    result.grams = offers[0].grams;
  } else if (offers.length > 1) {
    result.grams = "";
    result.hint = "有多个价格，请选实际适用的一项，或手动填写。";
  }
  if (gift) {
    result.grams = "";
    result.price = "";
    result.hint = result.hint + "含买赠活动，请填写实付总价与同种食材的到手总克数。";
  } else if (!result.grams && offers.length <= 1) {
    result.hint = "请核对包装数量，手动填写与标价对应的总克数。";
  }
  var normalized = normalizeSearchWords(text);
  // 先认出“小番茄”和“猪大排”等完整品名，再考虑较短的名称
  var longest = 0;
  for (var index = 0; index < market.length; index = index + 1) {
    var item = market[index];
    var name = normalizeSearchWords(item.name);
    if (name.length > longest && normalized.includes(name)) {
      result.ingredientId = item.id;
      longest = name.length;
    }
  }
  return result;
}
