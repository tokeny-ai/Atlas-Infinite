// Search-only snapshot of Tokeny electron/services/presentation/slideDsl/webPhotoSearch.ts. No arbitrary downloads.
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BLOCKED_HOST_PATTERNS = [
    'vcg.com',
    'veer.com',
    'shutterstock',
    'gettyimages',
    'istockphoto',
    'depositphotos',
    '123rf',
    'alamy.com',
    'dreamstime',
    'nipic.com',
    'ooopic.com',
    '58pic.com',
    '699pic.com',
    '588ku.com',
    '616pic.com',
    'shetu66.com',
    '90sheji.com',
    'yipic.cn',
    'paixin.com',
    'ibaotu.com',
    'huitu.com',
    'redocn.com',
    'photophoto.cn',
    'vjshi.com',
    'tukuppt.com',
    'doc88.com',
    'book118.com',
    'bilibili.com',
    'hdslb.com',
    'quanmin.baidu.com',
    'haokan.baidu.com',
    'douyin',
    'ixigua',
    'kuaishou',
    'miaobi-lite',
    'duitang.com',
    'huaban.com',
    'sinaimg.cn',
    'weibo.com',
    'weibo.cn',
    'xhscdn.com',
    'xiaohongshu.com',
    'dpfile.com',
    'dianping.com',
    'csdnimg.cn',
    'csdn.net',
    '360doc.com',
    'zhimg.com',
    'vacations.ctrip.com',
    'dtlandingsuper',
];
const NON_PHOTO_TITLE_RE = /手绘|卡通|插画|简笔画|漫画|模板|PPT|海报|表情包|头像|二维码|截图|矢量|素材网|抖音|快手|微博|小红书|大众点评|水印|视频|思维导图|流程图|跟团游|自由行|爆单|纯玩|特价|报价|促销|套餐|升级\d钻|@[一-鿿\w-]{2,16}/i;
const LISTICLE_TITLE_RE = /十大|盘点|合集|排行榜|必打卡|不看等于白来|几大景点|攻略大全|周边游|哪些地方好玩/i;
const AUTHORITATIVE_PHOTO_HOSTS = [
    'c-ctrip.com',
    'ctrip.com',
    'bkimg.cdn.bcebos.com',
    'mafengwo',
    'dili360',
    'xinhuanet',
    'news.cn',
    '.gov.cn',
    '.edu.cn',
    'thepaper.cn',
    'people.com.cn',
    'chinanews.com',
    'wikimedia.org',
    'unsplash.com',
    'pexels.com',
];
const SOCIAL_STICKER_EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
export function isSafePublicHttpUrl(rawUrl) {
    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
            return false;
        if (parsed.username || parsed.password)
            return false;
        const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
        if (!host ||
            host === 'localhost' ||
            host.endsWith('.localhost') ||
            host.endsWith('.local') ||
            host.endsWith('.internal') ||
            host === '::1' ||
            host === '0.0.0.0') {
            return false;
        }
        const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
        if (ipv4) {
            const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
            if (a === 10 ||
                a === 127 ||
                a === 0 ||
                (a === 169 && b === 254) ||
                (a === 192 && b === 168) ||
                (a === 172 && b >= 16 && b <= 31) ||
                (a === 100 && b >= 64 && b <= 127)) {
                return false;
            }
        }
        if (host.includes(':') && (/^fe80:/i.test(host) || /^fc|^fd/i.test(host))) {
            return false;
        }
        return true;
    }
    catch {
        return false;
    }
}
function cleanHtmlTags(raw) {
    return raw.replace(/<\/?[a-zA-Z][^>]*>/g, '').replace(/\s+/g, ' ').trim();
}
async function fetchBaiduCandidates(query, timeoutMs) {
    const url = `https://image.baidu.com/search/acjson?tn=resultjson_com&ipn=rj&ct=201326592&fp=result` +
        `&word=${encodeURIComponent(query)}&queryWord=${encodeURIComponent(query)}` +
        `&cl=2&lm=-1&ie=utf-8&oe=utf-8&st=-1&hd=1&rn=25&pn=0`;
    const res = await fetch(url, {
        headers: {
            'User-Agent': BROWSER_UA,
            Accept: 'application/json, text/javascript, */*; q=0.01',
            'Accept-Language': 'zh-CN,zh;q=0.9',
            Referer: 'https://image.baidu.com/',
        },
        signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok)
        return [];
    const txt = await res.text();
    const parsed = JSON.parse(txt.replace(/\\'/g, "'"));
    const out = [];
    for (const it of parsed.data ?? []) {
        if (!it)
            continue;
        const replace0 = Array.isArray(it.replaceUrl) ? it.replaceUrl[0] : undefined;
        const imageUrl = String(replace0?.ObjURL || it.middleURL || it.thumbURL || '').trim();
        const refererUrl = String(replace0?.FromURL || 'https://image.baidu.com/').trim();
        const title = cleanHtmlTags(String(it.fromPageTitleEnc || it.fromPageTitle || ''));
        const width = Number(it.width) || 0;
        const height = Number(it.height) || 0;
        if (imageUrl) {
            out.push({ source: 'baidu', title, imageUrl, refererUrl, width, height });
        }
    }
    return out;
}
async function fetchSo360Candidates(query, timeoutMs) {
    const url = `https://image.so.com/j?q=${encodeURIComponent(query)}&src=srp` +
        `&correct=${encodeURIComponent(query)}&sn=0&pn=25&zoom=1`;
    const res = await fetch(url, {
        headers: {
            'User-Agent': BROWSER_UA,
            Accept: 'application/json',
            'Accept-Language': 'zh-CN,zh;q=0.9',
            Referer: 'https://image.so.com/',
        },
        signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok)
        return [];
    const parsed = (await res.json());
    const out = [];
    for (const it of parsed.list ?? []) {
        if (!it || !it.img)
            continue;
        const imageUrl = String(it.img).trim();
        const refererUrl = String(it.link || 'https://image.so.com/').trim();
        const title = cleanHtmlTags(String(it.title || ''));
        const width = Number(it.width) || 0;
        const height = Number(it.height) || 0;
        out.push({ source: 'so360', title, imageUrl, refererUrl, width, height });
    }
    return out;
}
async function fetchWikimediaCandidates(query, timeoutMs) {
    const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6` +
        `&gsrsearch=${encodeURIComponent(query)}&gsrlimit=10&prop=imageinfo` +
        `&iiprop=url|size&iiurlwidth=1920&format=json`;
    const res = await fetch(url, {
        headers: { 'User-Agent': 'TokenySlideDSL/1.0' },
        signal: AbortSignal.timeout(Math.min(3500, timeoutMs)),
    });
    if (!res.ok)
        return [];
    const parsed = (await res.json());
    const out = [];
    for (const page of Object.values(parsed.query?.pages ?? {})) {
        const ii = Array.isArray(page.imageinfo) ? page.imageinfo[0] : undefined;
        const imageUrl = String(ii?.thumburl || ii?.url || '').trim();
        if (!imageUrl || /\.svg$/i.test(imageUrl))
            continue;
        out.push({
            source: 'wikimedia',
            title: String(page.title || '').replace(/^File:/i, ''),
            imageUrl,
            refererUrl: 'https://commons.wikimedia.org/',
            width: Number(ii?.thumbwidth || ii?.width) || 0,
            height: Number(ii?.thumbheight || ii?.height) || 0,
        });
    }
    return out;
}
export function scoreAndFilterPhotoCandidates(rawCandidates, query, options = {}) {
    const orientation = options.orientation ?? 'any';
    const minW = options.minWidth ?? 720;
    const minH = options.minHeight ?? 450;
    const limit = options.limit ?? 15;
    const queryTerms = query
        .split(/[\s,，、·/]+/)
        .map(s => s.trim())
        .filter(s => s.length >= 2 && !/^(实拍|高清|摄影|照片|图片|实景|风景|风光)$/.test(s));
    const seenUrls = new Set();
    const results = [];
    for (const c of rawCandidates) {
        if (!isSafePublicHttpUrl(c.imageUrl))
            continue;
        if (seenUrls.has(c.imageUrl))
            continue;
        seenUrls.add(c.imageUrl);
        const combinedUrl = `${c.imageUrl} ${c.refererUrl}`.toLowerCase();
        if (BLOCKED_HOST_PATTERNS.some(pat => combinedUrl.includes(pat)))
            continue;
        if (!NON_PHOTO_TITLE_RE.test(query) && NON_PHOTO_TITLE_RE.test(c.title))
            continue;
        if (c.width > 0 && c.height > 0 && (c.width < minW || c.height < minH))
            continue;
        let score = 0;
        let matchedTermCount = 0;
        for (const term of queryTerms) {
            if (c.title.toLowerCase().includes(term.toLowerCase())) {
                score += 18;
                matchedTermCount++;
            }
        }
        if (queryTerms.length > 0 && matchedTermCount === queryTerms.length) {
            score += 15;
        }
        if (queryTerms.length > 0 && matchedTermCount === 0 && c.source !== 'wikimedia') {
            score -= 20;
        }
        if (AUTHORITATIVE_PHOTO_HOSTS.some(h => combinedUrl.includes(h))) {
            score += 28;
        }
        if (c.source === 'wikimedia') {
            score += 25;
        }
        if (LISTICLE_TITLE_RE.test(c.title)) {
            score -= 35;
        }
        if (SOCIAL_STICKER_EMOJI_RE.test(c.title)) {
            score -= 32;
        }
        if (c.width >= 1200)
            score += 14;
        if (c.width >= 1800)
            score += 8;
        if (c.width > 0 && c.height > 0) {
            const ratio = c.width / c.height;
            if (ratio < 0.58 || ratio > 3.2)
                continue;
            if (orientation === 'landscape') {
                score += ratio >= 1.25 && ratio <= 2.35 ? 24 : ratio < 1.0 ? -28 : 6;
            }
            else if (orientation === 'portrait') {
                if (ratio >= 1.15 && ratio <= 1.68 && c.width >= 1200) {
                    score += 16;
                }
                else if (ratio >= 0.68 && ratio <= 0.95 && c.width >= 900) {
                    score += 14;
                }
                else if (ratio < 0.66) {
                    score -= 22;
                }
            }
            else if (orientation === 'square') {
                score += ratio >= 0.8 && ratio <= 1.25 ? 22 : 0;
            }
        }
        results.push({ ...c, score });
    }
    results.sort((a, b) => b.score - a.score);
    return results.slice(0, limit);
}
export async function searchWebPhotos(query, options = {}) {
    const timeoutMs = options.timeoutMs ?? 7000;
    const settled = await Promise.allSettled([
        fetchBaiduCandidates(query, timeoutMs),
        fetchSo360Candidates(query, timeoutMs),
        ...(options.hybrid ? [fetchWikimediaCandidates(query, timeoutMs)] : []),
    ]);
    const combined = [];
    for (const s of settled) {
        if (s.status === 'fulfilled' && Array.isArray(s.value)) {
            combined.push(...s.value);
        }
    }
    return scoreAndFilterPhotoCandidates(combined, query, options);
}

const cache=new Map()
const sources=/(^|\.)(wikimedia\.org|c-ctrip\.com|ctrip\.com|bdstatic\.com|qyer\.com|itc\.cn|sinaimg\.cn|mafengwo\.net|qpic\.cn|126\.net|people\.com\.cn|news\.cn|xinhuanet\.com|zol-img\.com\.cn|weather\.com\.cn|china\.com\.cn|tuchong\.com|zol\.com\.cn|pconline\.com\.cn|sohu\.com|163\.com|travelchinaguide\.com|china\.com|sina\.com\.cn|chinadaily\.com\.cn|gov\.cn|zol\.com\.cn|byteimg\.com|imgix\.net|qunarzz\.com|imgtrip\.com|mzstatic\.com|autohome\.com\.cn|icdn\.ru|alicdn\.com|gtimg\.com|zol-img\.com\.cn|meipian\.cn|nphoto\.net|zcool\.cn|so\.com)$/i
// Prefer one pictured subject over a list of unrelated items on the same page.
export function subjectScore(term,title){
 const keys=term.split(/[ ·]+/).filter(t=>t.length>=2&&!/^(本帮菜|美食|小吃|实拍|小吃店|餐厅|照片|风景|菜品)$/.test(t))
 const subject=keys.at(-1)
 if(!subject)return 0
 if(!title.includes(subject))return -35
 const order=title.indexOf(subject)
 const specific=order<4?45:order<10?21:8
 const overview=/除了|合集|大全|等特色|等美食|盘点|\d+种|\d+家|\d+大|、.+、|包含|各种|不只有|制作过程|原材料|食材|教程/.test(title)
 return specific-(overview?65:0)
}
async function query(term,hybrid){
 const found=await searchWebPhotos(term,{orientation:'landscape',minWidth:530,minHeight:270,limit:45,timeoutMs:3100,hybrid})
 const list=[]
 for(const item of found){
   try{
    const u=new URL(item.imageUrl)
    if(!hybrid && /(^|\.)(wikimedia\.org|imgix\.net|icdn\.ru)$/.test(u.hostname)) continue
    if(!/^https?:$/.test(u.protocol)||u.port||u.username||u.password||!sources.test(u.hostname))continue
    u.protocol='https:'
    const ref=new URL(item.refererUrl)
    const page=/^https?:$/.test(ref.protocol)&&!ref.username&&!ref.password?ref.href:u.href
    const name=item.title
    const score=item.score+subjectScore(term,name)+(item.width>3500?-18:0)+(/c-ctrip|mafengwo/.test(u.hostname)?10:0)
      +(/航拍|俯瞰|鸟瞰|海景|全景|天际线|日落|日出|落日|日光下|风光|夜景|aerial|panorama|sunset/i.test(name)?42:0)
      +(/顶峰|山下|远眺|摄影|海岸线|老城|岛屿|沙滩|海滩|夕阳|海湾|港湾|晴空|蓝天|全貌|建筑群|view |skyline/i.test(name)?18:0)
      -(/panoramio|攻略|游记|必玩|等级|酒店|机位|出行|夏令营|雕塑|水族|海底世界|题字|牌匾|门票|碑石|的门|必去|合集|海报|全景网|全景视觉|地图|href=/i.test(name)?58:0)
      -(/\.jpg.*\.jpg|无标题/i.test(name)?10:0)
    list.push({url:u.href,title:item.title.slice(0,108),source:page,score})
   }catch{}
 }
 return list.sort((a,b)=>b.score-a.score).slice(0,9)
}
export function photos(q, hybrid=false){
 const term=String(q||'').trim().replace(/\s+/g,' ')
 if(!/^[\p{L}\p{N} ·-]{2,36}$/u.test(term)||/\d{7}|sk-|地址|电话|密码|住址|邮箱|个人信息/.test(term))return []
 const key = (hybrid?'mix:':'cn:')+term
 if(cache.get(key)?.until>Date.now())return cache.get(key).pending
 if(cache.size>45)cache.delete(cache.keys().next().value)
 const pending=query(term,hybrid).then(items=>{
   if(items.length)return items
   const plain=term.split(/[ ·]+/).slice(0,2).join(' ')
   if(plain!==term && plain.length>2)return query(plain,hybrid)
   return []
 }).catch(()=>[])
 cache.set(key,{pending,until:Date.now()+300000})
 return pending
}
