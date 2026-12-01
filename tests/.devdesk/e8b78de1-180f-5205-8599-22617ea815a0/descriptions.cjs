'use strict';

const assert = require('node:assert/strict');

// Expected behavior from the frozen source at 9a997f2365bfe0b52d638f0090a2e6b966d4cd28.
// Both navigation names and their translations come from index.html:56–58 and
// public/screenshots.js:9–25,146–148. The new label follows AC-01/AC-02.
const labels = {
  zh: ['欢迎', '截图', '关于'],
  en: ['Welcome', 'Screenshots', 'About']
};

// Welcome, index.html:139–187 (photo count, source, credit and status),
// 190–212 (request outcomes), 214–225 (arrows vs. buttons), 226–254 (zoom,
// focus, scroll and events); index.html:45 hides controls while enlarged.
const welcome = {
  zh: [
    ['五张 Pexels 风景照片', /(?:五|5)\s*张/, /Pexels/i, /风景|景观|自然/],
    ['当前张数、作者和加载反馈', /当前.{0,14}(?:张|图|序号|编号|进度)|(?:张数|序号|编号|第几张|图片进度|张次)/, /作者|摄影师/, /加载/],
    ['普通按钮双向循环', /上一张|上一幅/, /下一张|下一幅/, /循环|首尾相接|第一张.{0,28}(?:第五张|最后一张)|末张.{0,25}首张/],
    ['点击图片放大并还原', /点击|点按|点选/, /放大|全屏/, /还原|缩回|恢复原|退出放大/],
    ['放大时隐藏或停用切换按钮', /(?:放大|全屏)[^。；;.!?]{0,45}(?:隐藏|停用|不可用|无法使用|不能使用|不响应|停止)[^。；;.!?]{0,20}(?:按钮|控件)|(?:按钮|控件)[^。；;.!?]{0,30}(?:隐藏|停用|不可用|无法使用|不响应)/],
    ['聚焦图片时左右键浏览，首尾停止', /焦点|聚焦|选中图片/, /左右(?:方向|箭头)?键|左、右|←\s*[\/和、或]?\s*→|左箭头.{0,12}右箭头/, /首尾|边界|第一张.{0,60}(?:第五张|最后一张)/, /停止|停在|停留|不循环|不回绕|不越界|保持原图|不会切换|不跳转/],
    ['普通及放大视图可用方向键', /(?:普通|常规|未放大|缩略|正常)(?:视图|状态|模式)?[^。；;.!?]{0,48}(?:放大|全屏)[^。；;.!?]{0,45}(?:方向|箭头|左右键)|(?:方向|箭头|左右键)[^。；;.!?]{0,55}(?:普通|常规|未放大)[^。；;.!?]{0,24}(?:放大|全屏)/],
    ['Escape 和滚动恢复', /\bEsc(?:ape)?\b/i, /(?:恢复|还原)[^。；;.!?]{0,24}(?:滚动|卷动)(?:位置|设置)?|(?:滚动|卷动)(?:位置|设置)[^。；;.!?]{0,12}(?:恢复|还原)/],
    ['切换图片后可重试', /(?:切换|换)[^。；;.!?]{0,12}(?:图|一张)[^。；;.!?]{0,18}(?:重试|重新加载)/]
  ],
  en: [
    ['five Pexels landscape photos', /\b(?:five|5)\b/i, /Pexels/i, /landscape|scenic|scenery|nature/i],
    ['current count, author and loading feedback', /(?:current|photo|image)\s+(?:photo\s+|image\s+)?(?:number|index|position|count)|(?:progress|counter)|\b\d+\s*\/\s*5\b/i, /author|photograph(?:er|y credit)|credit/i, /load/i],
    ['normal previous and next controls wrap', /previous|prev\b/i, /next/i, /wrap|cycl(?:e|es|ing)|loop|first.{0,36}last|last.{0,36}first/i],
    ['click to enlarge and restore', /click|tap/i, /enlarge|zoom|expand/i, /restore|shrink|close|zoom out|return/i],
    ['controls unavailable when enlarged', /(?:hide|hidden|disabl|unavailable|stop|cannot|can’t|can't|not (?:available|respond|work))[^.!?]{0,38}(?:button|control)|(?:button|control)[^.!?]{0,38}(?:hid|disabl|unavailable|stop|do not work|don.t work|not (?:available|respond|work))/i],
    ['focused image supports left/right, stops at ends', /focus/i, /left\s*(?:\/|,|or|and|\s)\s*right|arrowleft.{0,16}arrowright|←\s*[\/&,]?\s*→/i, /first|last|ends|edges|boundar/i, /stops?|stay|no wrap|without wrap|do(?:es)? not wrap|won.t wrap|remain|do(?:es)?n.t wrap/i],
    ['arrows in normal and enlarged modes', /(?:normal|regular|ordinary|standard|unzoomed|non-zoomed|collapsed)[^.!?;]{0,52}(?:enlarged|zoomed|expanded)[^.!?;]{0,52}(?:arrows?|keys?)|(?:arrows?|keys?)[^.!?;]{0,72}(?:normal|regular|ordinary|standard|unzoomed|collapsed)[^.!?;]{0,38}(?:enlarged|zoomed|expanded)/i],
    ['Escape and scroll restoration', /\bEsc(?:ape)?\b/i, /(?:restore|recover|return)[^.!?;]{0,45}(?:scroll position|scrolling|scroll settings)|(?:scroll position|scrolling|scroll settings)[^.!?;]{0,24}(?:restor|recover)/i],
    ['switch image to retry', /(?:switch|change|move|select|try)[^.!?;]{0,40}(?:photo|image|picture)[^.!?;]{0,37}(?:retry|try again|reload)|(?:retry|try again)[^.!?;]{0,25}(?:switch|change|select)[^.!?;]{0,30}(?:photo|image|picture)/i]
  ]
};

// Screenshots, index.html:76–86 and public/screenshots.js:11–32 (local Mac,
// permission and feedback), 93–144,174–182 (grid, missing slots and zoom),
// 193–232,255 (history, retry, capture outcome and targeted removal).
const screenshots = {
  zh: [
    ['本机 Mac 后台及屏幕录制权限', /本机|本地/, /mac(?:OS)?/i, /后台|后端|服务/, /屏幕(?:与系统音频)?录制|屏幕[录捕]屏|录屏/, /授权|许可|权限|允许|准许/],
    ['框选桌面区域、保存、取消和失败反馈', /框选|拖动|拖拽|选择|选取/, /桌面/, /区域|范围/, /保存/, /取消/, /失败|出错/, /反馈|提示|状态|结果|显示/],
    ['查看、刷新历史，失败后重试并可删除指定截图', /查看|浏览|显示/, /历史/, /刷新|重新加载|重载/, /失败|出错/, /重试/, /删除/],
    ['方向键在截图网格移动，缺位停留', /网格|格子|行列/, /上下左右|四[向个]|上[下、，和\/]+|↑.*↓/, /左右|左[、，和\/]+右|四[向个]|←.*→/, /缺位|没有(?:对应|相邻|目标|截图)|没有图|无(?:对应|相邻|目标|可移动)|空位|空格|边界/, /停留|停在|停止|保持|原位|不移动|不会移动|不切换/],
    ['放大时移动、点击还原及 Escape、滚动恢复', /点击|点按|点选/, /(?:放大|全屏)[^。；;.!?]{0,56}(?:相邻|方向键|切换|移动)|(?:相邻|方向键|切换|移动)[^。；;.!?]{0,48}(?:保持|继续|仍)[^。；;.!?]{0,12}放大/, /\bEsc(?:ape)?\b/i, /还原|退出放大|恢复原/, /滚动|卷动/]
  ],
  en: [
    ['local Mac backend and screen recording permission', /local|on (?:this|your) Mac/i, /\bmac(?:OS)?\b/i, /backend|server/i, /screen\s+(?:and system audio\s+)?recording/i, /permission|grant|allow|access/i],
    ['select desktop region, save, cancel and report failure', /select|drag|draw/i, /desktop|screen/i, /region|area/i, /sav/i, /cancel/i, /fail|error/i, /feedback|message|indicat|show|status|display|result/i],
    ['view and refresh history, retry failures and delete', /view|browse|see|display|list/i, /history/i, /refresh|reload/i, /fail|error/i, /retry|try again/i, /delet|remov/i],
    ['four-way grid navigation stops at missing cells', /grid|row|column/i, /up\s*(?:\/|,|or|and|\s)\s*down|\b(?:all four|four[- ]way|four directions)\b|↑.*↓|\bup\b[^.!?]{0,35}\bdown\b/i, /left\s*(?:\/|,|or|and|\s)\s*right|\b(?:all four|four[- ]way|four directions)\b|←.*→|\bleft\b[^.!?]{0,35}\bright\b/i, /no (?:neighbor|target|adjacent|cell|screenshot)|empty|missing|edge|gap|no.{0,16}(?:image|item)/i, /stays?|remain|stops?|do(?:es)? not move|won.t move|keep|no movement/i],
    ['move while enlarged, click or Escape to restore with scroll recovery', /click|tap/i, /(?:enlarged|zoomed|expanded)[^.!?;]{0,72}(?:neighbor|adjacent|mov|switch|arrows?)|(?:neighbor|adjacent|mov|switch|arrows?)[^.!?;]{0,72}(?:stay|remain|keep)[^.!?;]{0,24}(?:enlarged|zoomed|expanded)/i, /\bEsc(?:ape)?\b/i, /restore|recover|return|close|shrink/i, /scroll/i]
  ]
};

const outcomes = {
  zh: {
    success: /成功|正常加载|加载完成|加载后/,
    visible: /(?:显示|看到|呈现|展示)(?:出)?(?:所选|新的?|另一张|相邻|目标)(?:图|片|张)?|(?:新图|相邻图片|目标图片)[^。；;.!?]{0,16}(?:可见|显示|呈现)|继续(?:以)?放大(?:方式|状态)?(?:显示|查看|浏览)(?:新图|图片)?/,
    enlarged: /(?:保持|继续|仍|维持)[^。；;.!?]{0,14}(?:放大|全屏)|在放大(?:状态|模式|视图)(?:下)?(?:显示|查看)/,
    failure: /加载失败|加载出错|加载.{0,5}失败|如果失败|若失败|失败(?:时|则|后)/,
    exit: /(?:自动)?退出放大|(?:自动)?关闭放大|结束放大|回到普通|还原(?:为|到|至)?普通|恢复(?:为|到|至)?普通/,
    scroll: /(?:恢复|还原)[^。；;.!?]{0,32}(?:滚动|卷动)|(?:滚动|卷动)[^。；;.!?]{0,26}(?:恢复|还原)/,
    scrollSettings: /滚动[^。；;.!?]{0,16}(?:设置|状态|方式|行为|锁定)|解除[^。；;.!?]{0,14}(?:滚动|卷动)锁定|解锁(?:页面)?滚动/,
    hidden: /隐藏(?:图|照片)|不显示(?:图|照片)|(?:图|照片)[^。；;.!?]{0,12}(?:隐藏|不再显示)/,
    notice: /(?:显示|出现|呈现|给出|提供)[^。；;.!?]{0,22}(?:提示|错误信息|失败信息)|(?:提示|告知|说明)[^。；;.!?]{0,14}(?:失败|错误)/
  },
  en: {
    success: /(?:success|loads? normally|finishes loading|once (?:it|the (?:next|new) (?:image|photo)) loads?|after (?:it|the (?:next|new) (?:image|photo)) loads?)\w*/i,
    visible: /(?:show|display|see|view)\w*[^.!?;]{0,29}(?:new|next|adjacent|selected|replacement)\s+(?:image|photo|picture)|(?:new|next|adjacent|selected|replacement)\s+(?:image|photo|picture)[^.!?;]{0,25}(?:appear|show|visible|display)/i,
    enlarged: /(?:stay|keep|remain|still|continue|maintain)\w*[^.!?;]{0,45}(?:enlarged|zoomed|expanded|zoom|enlargement)|display\w*[^.!?;]{0,25}(?:in|at) (?:an? enlarged|full|zoomed)/i,
    failure: /fail\w* to load|load(?:ing)?\s+(?:fail\w*|error)|(?:if|when|on) (?:it |the (?:new )?(?:image|photo) )?fail\w*|(?:if|when) (?:the (?:new )?(?:photo|image)|it) (?:does not|doesn.t) load/i,
    exit: /(?:exit|leave|close|end|cancel)\w*[^.!?;]{0,25}(?:zoom|enlarg|expanded)|return\w*[^.!?;]{0,25}(?:normal|regular|standard)/i,
    scroll: /restor\w*[^.!?;]{0,65}(?:scroll position|scrolling|scroll settings)|(?:scroll position|scrolling|scroll settings)[^.!?;]{0,26}restor/i,
    scrollSettings: /scroll(?:ing)?[^.!?;]{0,22}(?:settings|behaviou?r|state|lock)|(?:unlock|re-enable|reenable|resume)\w*[^.!?;]{0,18}scroll/i,
    hidden: /(?:hide|hides|hidden)[^.!?;]{0,25}(?:image|photo|picture)|(?:image|photo|picture)[^.!?;]{0,28}(?:hidden|not (?:displayed|shown)|disappears)/i,
    notice: /(?:show|display|report|present|see|provide)\w*[^.!?;]{0,45}(?:error|failure|failed)[^.!?;]{0,22}(?:message|notice|hint|prompt|feedback)|(?:error|failure)[^.!?;]{0,14}(?:message|notice|hint|prompt|feedback)/i
  }
};

function checkGroups(text, rules) {
  for (const [meaning, ...patterns] of rules) {
    for (const pattern of patterns) assert.match(text, pattern, meaning);
  }
}

function checkWelcomeOutcomes(text, language) {
  const rules = outcomes[language];
  // Establish that each result belongs to its load condition. Nearby sentences may
  // elaborate a branch, but cannot borrow statements from the opposite branch.
  const sentences = text.split(language === 'zh' ? /[。！？；;]+/ : /[.!?;]+\s*/);
  function branch(marker, opposite, expected, meaning) {
    const candidates = sentences.flatMap((sentence, index) => {
      const match = sentence.match(marker);
      if (!match) return [];
      // Include the lead-in so prose such as "the image stays enlarged if it
      // loads" can express the same outcome without a prescribed clause order.
      const before = sentence.slice(0, match.index);
      const opposing = before.match(opposite);
      const begin = opposing ? opposing.index + opposing[0].length : 0;
      const nearby = [sentence.slice(begin), ...sentences.slice(index + 1, index + 3)].join(' ');
      const after = nearby.slice(match.index - begin + match[0].length);
      const stop = after.search(opposite);
      return [stop < 0 ? nearby : nearby.slice(0, nearby.length - after.length + stop)];
    });
    assert.ok(candidates.some(candidate => expected.every(key => rules[key].test(candidate))),
      meaning + ' · ' + text);
  }
  branch(rules.success, rules.failure, ['visible', 'enlarged'], '当前请求成功后显示新图并维持放大');
  branch(rules.failure, rules.success, ['exit', 'scroll', 'scrollSettings', 'hidden', 'notice'], '当前请求失败后退出放大、恢复滚动、隐藏图片并提示');
}

function checkDescription(type, text, language) {
  if (type === 'welcome') {
    checkGroups(text, welcome[language]);
    checkWelcomeOutcomes(text, language);
    assert.doesNotMatch(text, /区域截图|刷新历史|删除截图|screen\s+recording|capture\s+(?:a\s+)?(?:desktop\s+)?region|refresh\s+(?:the\s+)?(?:screenshot\s+)?history/i, '欢迎条目归属');
  } else {
    checkGroups(text, screenshots[language]);
    assert.doesNotMatch(text, /Pexels|五张风景|five\s+(?:scenic\s+|nature\s+|landscape\s+)?photos/i, '截图条目归属');
  }
}

module.exports = {labels, checkDescription};
