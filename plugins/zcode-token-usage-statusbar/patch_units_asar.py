# -*- coding: utf-8 -*-
"""⚙ → ZCode 增强 的界面归档（app.asar）宿主补丁单元。

四个单元的锚点常量与变换逻辑逐行取自 zcode-local-patches/asar_patch.py（2026-12-31 的
4.2.3 适配版），按行段脚本化抽取组装（不手抄，杜绝漂移）：常量区、AsarError、
HostWatchStorm（目录监视风暴）、PreviewWatch（预览面板自动刷新）、ImmGuideUI（立即引导
界面半）、AnnoCards（已发送消息注释摊开）。

与运行时单元（patch_units.py，目标 zcode.cjs）的差异：
- 落点在 app.asar 归档内，读取走本模块的精简只读解析，写入不在这里——本模块只产出
  modify 表（{归档内路径: 新字节}），由 patch_install 的重打包流程（install/supplement/
  remove）并入原子替换；因此 asar 单元不支持 enhance-apply 即时应用，开关变更在下次
  插件安装 / 更新 / 修复安装时生效，生效需完全退出并重启 ZCode。
- 界面半与运行时半的联动：imm-guide-ui（本模块）与 imm-guide-rt（patch_units，目标
  zcode.cjs）共用 config 键 enhance_patch_imm_guide；运行时半仅在界面半已就位或锚点可用时启用，
  任一半锚点失效则两半均不新写入。
- 外部工具（zcode-local-patches 的 asar_patch.py）打的同 key 补丁：标记与插入段逐字节同源，
  applied 判定直接识别为已应用。本模块只撤除自己写入的补丁（归属登记在运行目录
  .zusage-asar-units-owned.json）；外部工具预先打好的同名补丁原样保留，开关关闭与卸载均不代剥。

Python 3.8+ 标准库。
"""
import json
import re
import struct
from pathlib import Path


def read_header_raw(stream):
    """布局同 patch_install.read_header：前 16 字节 pickle 前缀，header JSON 紧随其后，base = 8 + b。"""
    stream.seek(0)
    prefix = stream.read(16)
    if len(prefix) < 16:
        raise ValueError("归档头不完整")
    a, b, _c, d = struct.unpack("<4I", prefix)
    if a != 4:
        raise ValueError("归档头前缀异常: %r" % a)
    return json.loads(stream.read(d)), 8 + b


def iter_entries(node, prefix=""):
    for name, child in node.get("files", {}).items():
        path = prefix + name
        if "files" in child:
            for item in iter_entries(child, path + "/"):
                yield item
        else:
            yield path, child


def lookup_node(header, path):
    node = header
    for part in path.split("/"):
        if "files" not in node or part not in node["files"]:
            return None
        node = node["files"][part]
    return node


def asar_entry_bytes(asar_path, entry):
    """读归档内一个文件的原始字节（unpacked 条目读旁路文件）。"""
    with open(asar_path, "rb") as stream:
        header, base = read_header_raw(stream)
        node = lookup_node(header, entry)
        if node is None or "files" in node:
            raise KeyError(entry)
        if node.get("unpacked"):
            import os
            side = Path(str(asar_path) + ".unpacked/" + entry)
            return side.read_bytes()
        stream.seek(base + int(node["offset"]))
        return stream.read(node["size"])


def asar_iter_asset_files(asar_path, prefix="out/renderer/assets/"):
    """产出 (entry 路径, 字节)——指定前缀下的全部文件（styles-* 内容哈希名按内容识别）。"""
    with open(asar_path, "rb") as stream:
        header, base = read_header_raw(stream)
        for path, node in iter_entries(header):
            if not path.startswith(prefix) or "files" in node:
                continue
            stream.seek(base + int(node["offset"]))
            yield path, stream.read(node["size"])




HOST_BUNDLE = "out/host/index.js"
FWS_TOKENS = (b'"createFileWatcherService"', b'"resolveFileWatchChangedPath"', b'"flushChange"', b'"emitChange"')
# 路径解析函数 function 名(e,t){if(t===null)return;let n=t.toString().trim();return n?X(e,n):void 0}i(名,"resolveFileWatchChangedPath");
# 组：1=解析函数名
_FWS_RESOLVE = re.compile(
    rb'function ([$\w]+)\(([$\w]+),([$\w]+)\)\{if\(\3===null\)return;'
    rb'let ([$\w]+)=\3\.toString\(\)\.trim\(\);return \4\?[$\w]+\(\2,\4\):void 0\}'
    rb'i\(\1,"resolveFileWatchChangedPath"\);')
# 服务函数头里的日志变量 function 名(e){let 日志=e?.logger??X("file-watcher")      组：3=日志变量
_FWS_LOGGER = re.compile(rb'function ([$\w]+)\(([$\w]+)\)\{let ([$\w]+)=\2\?\.logger\?\?[$\w]+\("file-watcher"\)')
# 清理函数 function 名(S){let k=表.get(S);k&&(…)}i(名,"cleanup");        组：1=清理函数名 4=监视表
_FWS_CLEANUP = re.compile(
    rb'function ([$\w]+)\(([$\w]+)\)\{let ([$\w]+)=([$\w]+)\.get\(\2\);\3&&\(.{0,300}?\)\}i\(\1,"cleanup"\);')
# 事件发送函数 function 名(S,k){…S.changeEmitter.fire({dirPath:S.path,…})}i(名,"emitChange");     组：1=发送函数名
_FWS_EMIT = re.compile(
    rb'function ([$\w]+)\(([$\w]+),([$\w]+)\)\{.{0,300}?\.changeEmitter\.fire\(\{dirPath:\2\.path,.{0,120}?\)\}'
    rb'i\(\1,"emitChange"\);')
# 插入段里的路径归一化：去掉 \\?\ 前缀（UNC 形式 \\?\UNC\服务器\… 还原成 \\服务器\…），转小写。
# JS 源码里 "\\\\?\\" 是四个反斜杠加问号加两个反斜杠的字面量，即 \\?\。
_FWS_NORM = (rb'Q=>{Q=Q.startsWith("\\\\?\\")?Q.slice(4,7)==="UNC"?"\\\\"+Q.slice(8):Q.slice(4):Q;'
             rb'return Q.toLowerCase()}')

# 补丁 13：渲染层主包里的预览面板组件，以及它前面的官方 PPTX 文件监视钩子。四个识别串只在主包里同时出现。
PW_TOKENS = (b"[PptxFileWatch]", b"[PreviewPane]", b"reloadGeneration", b"readBinaryPreview(")
PW_HELPER = b"__zlpPW"      # 插入的钩子函数名
PW_GEN = b"__zlpGen"        # 组件里接收「刷新代号」的变量名
# 官方的「变更的就是这个文件吗」判定函数 function 名(e,t){return e.changedPath?归一(e.changedPath)===归一(t):!0}
# 后面紧跟官方 PPTX 监视钩子的头与体内取所在目录、订阅变更的那几句。插入的钩子放在判定函数前面，
# 与它看见同一批外部名字（React 命名空间、取所在目录的函数、判定函数、日志）。
_PW_HOOK = re.compile(
    rb'function (?P<pred>[$\w]+)\((?P<pa>[$\w]+),(?P<pb>[$\w]+)\)\{return (?P=pa)\.changedPath\?(?P<norm>[$\w]+)\((?P=pa)\.changedPath\)===[$\w]+\((?P=pb)\):!0\}'
    rb'function (?P<hook>[$\w]+)\(\{filePath:(?P<fp>[$\w]+),fileWatcherService:(?P<svc>[$\w]+)\}\)\{'
    rb'let\[[$\w]+,(?P<set>[$\w]+)\]=\(0,(?P<react>[$\w]+)\.useState\)\(\{filePath:null,fileWatcherService:null,ready:!1,reloadGeneration:0\}\);'
    rb'return\(0,(?P=react)\.useEffect\)\(\(\)=>\{let (?P<dead>[$\w]+)=!1,[$\w]+=null,[$\w]+=null;'
    rb'if\((?P=set)\(\{filePath:(?P=fp),fileWatcherService:(?P=svc),ready:!1,reloadGeneration:0\}\),!(?P=fp)\)return\(\)=>\{(?P=dead)=!0\};'
    rb'let (?P<dir>[$\w]+)=(?P<dirname>[$\w]+)\((?P=fp)\);return (?P=dir)\?\((?P=svc)\.watch\(\{path:(?P=dir)\}\)\.then\(\(\{id:(?P<id>[$\w]+)\}\)=>\{'
    rb'if\((?P=dead)\)\{(?P=svc)\.unwatch\(\{id:(?P=id)\}\);return\}[$\w]+=(?P=id)[,;][$\w]+=(?P=svc)\.onDynamicChange\((?P=id)\)\((?P<ev>[$\w]+)=>\{(?P=pred)\((?P=ev),(?P=fp)\)&&\((?P<log>[$\w]+)\.debug\(\`\[PptxFileWatch\]')
# 预览面板组件里取服务对象的那句：_=FD(h,m?.workspaceRemoteSessionId,m?.workspaceIdentity),v=_.fileWatcherService,
# {fileService:y,mediaPreviewService:b}=l??_,      插入钩子调用就在这一句后面（同一个 let 串里加一个声明）
_PW_COMPONENT_HEAD = re.compile(
    rb'(?P<services>[$\w]+)=(?P<fd>[$\w]+)\((?P<ws>[$\w]+),(?P<entry>[$\w]+)\?\.workspaceRemoteSessionId,(?P=entry)\?\.workspaceIdentity\),'
    rb'(?P<fws>[$\w]+)=(?P=services)\.fileWatcherService,\{fileService:(?P<fs>[$\w]+),mediaPreviewService:(?P<mps>[$\w]+)\}=(?P<rs>[$\w]+)\?\?(?P=services),')
# 四个预览目标的定义：Me=useMemo(()=>TYn(m),[m]),Ne=…,Pe=…,Fe=useMemo(()=>m?.type===`file`?Dd(m.path):null,[m]),
_PW_TARGETS = re.compile(
    rb'(?P<image>[$\w]+)=\(0,(?P<react>[$\w]+)\.useMemo\)\(\(\)=>[$\w]+\((?P<entry>[$\w]+)\),\[(?P=entry)\]\),'
    rb'(?P<media>[$\w]+)=\(0,(?P=react)\.useMemo\)\(\(\)=>[$\w]+\((?P=entry)\),\[(?P=entry)\]\),'
    rb'(?P<pdf>[$\w]+)=\(0,(?P=react)\.useMemo\)\(\(\)=>[$\w]+\((?P=entry)\),\[(?P=entry)\]\),'
    rb'(?P<office>[$\w]+)=\(0,(?P=react)\.useMemo\)\(\(\)=>(?P=entry)\?\.type===`file`\?[$\w]+\((?P=entry)\.path\):null,\[(?P=entry)\]\),')
# 应用后文本读取副作用的头：__zlpPW.k(路径,代号)||(官方那几句),     逆向时名字从这里取。
# 第 3 参是旧版（v2）的滚动容器取值，仅在拆除已装旧段时出现，重建官方原文用不到它
_PW_PATCHED_HEAD = re.compile(
    rb'__zlpPW\.k\((?P<text>[$\w]+)\?\.path,__zlpGen(?:,(?P<keep>[$\w]+(?:\.current)?))?\)\|\|\('
    rb'(?P<metrics>[$\w]+)\.current=\{scrollHeight:0,scrollTop:0\},(?P<setc>[$\w]+)\(null\),(?P<settl>[$\w]+)\(!1\),'
    rb'(?P<setpt>[$\w]+)\(!1\),(?P<seterr>[$\w]+)\(null\),(?P<setload>[$\w]+)\(!!(?P=text)\),'
    rb'(?P<scroller>[$\w]+)\.current&&\((?P=scroller)\.current\.scrollTop=0\)\),')
# 钩子调用：当前 4 参（末参 fileService，stat 核实用），旧版 3 参；拆除只按结构删、不看参数个数
PW_HOOK_CALL = re.compile(rb'__zlpGen=__zlpPW\([$\w]+,[$\w]+,[$\w]+(?:,[$\w]+)?\),')

# 补丁 8 的界面部分 [imm-guide-ui]：「立即引导」——Ctrl+Shift+Enter 发送的消息打断当前输出。三处改动都在界面主包里：
#   官方默认只绑了两个键：Enter = 发送、Shift+Enter = 换行（设置里可改）；Ctrl+Enter（Mac 上 ⌘+Enter）是官方的
#   「带修饰键提交」；Ctrl+Shift+Enter 没绑任何功能，官方按下后只是换行。
#   ① 输入框的 Enter 键处理：Ctrl（Mac 上 ⌘）+Shift+Enter 且没在设置里绑给别的功能 → 走官方的「带修饰键提交」，
#      并记一个时间戳（globalThis.__zlpIG）；其余 Enter 组合一进来先清标记，再按官方原逻辑走。
#   ② 「带修饰键提交」的回调：标记在（3 秒内）→ 这条消息按 guide 投递（不管「交互行为」设的是引导还是排队）。
#   ③ 运行时命令的组装函数：标记在且是 sendText、3 秒内 → 命令号前加 zlpig-，标记用掉即清。
# 运行时那一半（reapply-patch.py 的补丁 8）只认带 zlpig- 前缀的命令号。
IG_UI_TOKENS = (b"onModifiedSubmit:", b"composerInsertNewline", b"chat.followup.addToQueue", b"[v4-composer]")
# ① 输入框 Enter 键钩子的头：function 名({onSubmit:e,onModifiedSubmit:t,disabled:n,submitDisabled:r,allowSubmitWhenEmpty:i,enterSubmits:a}){let[o]=上下文(),
IG_KEY_HEAD = re.compile(
    rb'function (?P<fn>[$\w]+)\(\{onSubmit:(?P<sub>[$\w]+),onModifiedSubmit:(?P<mod>[$\w]+),disabled:(?P<dis>[$\w]+),'
    rb'submitDisabled:(?P<sdis>[$\w]+),allowSubmitWhenEmpty:(?P<allow>[$\w]+),enterSubmits:(?P<enter>[$\w]+)\}\)'
    rb'\{let\[[$\w]+\]=(?P<ctx>[$\w]+)\(\),[$\w]+=[$\w]+\(\),')
#    其内 Enter 命令的回调开头：…if(ev.isComposing)return!1;let l=取文本(editorState),u=快捷键表.current,d=归类(ev,u);if(d===`newline`)return!1;
IG_KEY_HANDLER = re.compile(
    rb'if\((?P<ev>[$\w]+)\.isComposing\)return!1;let (?P<text>[$\w]+)=[$\w]+\((?P<ed>[$\w]+)\.getEditorState\(\)\),'
    rb'(?P<sh>[$\w]+)=[$\w]+\.current,(?P<kind>[$\w]+)=[$\w]+\((?P=ev),(?P=sh)\);if\((?P=kind)===`newline`\)return!1;')
#    回调里官方的「带修饰键提交」：FZ(t(l))&&RZ(o)   ——取 FZ / RZ 两个校验-清空函数的压缩名
IG_KEY_SUBMIT = re.compile(rb'(?P<fz>[$\w]+)\((?P<mod>[$\w]+)\((?P<text>[$\w]+)\)\)&&(?P<rz>[$\w]+)\((?P<ed>[$\w]+)\),!0\)')
# ② 带修饰键提交的回调：V=useCallback(e=>{let t=配置.current?.config.followupMode;return S.current=e,Nr(void 0,void 0,void 0,t?_G(t):void 0),!1},[Nr])
IG_SUBMIT = re.compile(
    rb'(?P<cb>[$\w]+)=\(0,(?P<react>[$\w]+)\.useCallback\)\((?P<arg>[$\w]+)=>\{let (?P<fm>[$\w]+)=(?P<cfg>[$\w]+)\.current\?\.config\.followupMode;'
    rb'return (?P<st>[$\w]+)\.current=(?P=arg),(?P<nr>[$\w]+)\(void 0,void 0,void 0,(?P=fm)\?(?P<map>[$\w]+)\((?P=fm)\):void 0\),!1\},\[(?P=nr)\]\)')
# ③ 运行时命令的组装：return{commandId:ha(),clientId:Lme(),sessionId:e.sessionId,…
IG_CMD = re.compile(
    rb'return\{commandId:(?P<gen>[$\w]+)\(\),clientId:(?P<cid>[$\w]+)\(\),sessionId:(?P<arg>[$\w]+)\.sessionId,'
    rb'(?s:.{0,200}?)type:(?P=arg)\.type,payload:[$\w]+,issuedAt:Date\.now\(\)\}\}')
IG_UI_FLAG = b"__zlpIG"

# 补丁 17 [anno-cards]：已发送消息上的注释直接摊开显示。两处改动都在界面主包里：
#   ① 胶囊组件（画「N 条注释」的那个）前面插入三个函数：卡片列表、单张卡片、可展开的原文；
#   ② 「已发送消息」组件里把胶囊换成卡片列表（同一组件里另一处——机器人分组来的消息——不动）。
#   三个函数用的外部名字（React 命名空间、jsx 运行时、类名合并函数、取界面语言的钩子）从胶囊组件自己的
#   代码里取，换版本后压缩名变了也跟得上。
AC_TOKENS = (b"chat.selections.count", b"data-conversation-selection-reference-count", b"data-v4-user-input-attachment-pills")
AC_NAMES = (b"__zlpAnnoCards", b"__zlpAnnoCard", b"__zlpAnnoQuote")
AC_MARKER = b"/*zlp:anno-cards*/"
AC_END_MARKER = b"/*end zlp:anno-cards*/"
# ① 胶囊组件的头：function 名({references:e,contentAlign:t=`start`,numbered:n=!1,onRemove:r,onRemoveAll:i,onEdit:a}){let{intl:o,locale:s}=J(),[c,l]=(0,Q.useState)(null);
_AC_CHIP_HEAD = re.compile(
    rb'function (?P<chip>[$\w]+)\(\{references:[$\w]+,contentAlign:[$\w]+=`start`,numbered:[$\w]+=!1,'
    rb'onRemove:[$\w]+,onRemoveAll:[$\w]+,onEdit:[$\w]+\}\)\{let\{intl:[$\w]+,locale:[$\w]+\}=(?P<hook>[$\w]+)\(\),'
    rb'\[[^\]]+\]=\(0,(?P<react>[$\w]+)\.useState\)\(null\);')
#    胶囊组件体内（头之后 body_window 字节内）的三处佐证：确实是注释胶囊、jsx 运行时、类名合并函数
_AC_CHIP_PROOF = re.compile(rb'triggerProps:\{"data-conversation-selection-reference-count":[$\w]+\.length\}')
_AC_CHIP_JSX = re.compile(rb'return\(0,(?P<jsx>[$\w]+)\.jsxs\)\([$\w]+,\{contentAlign:')
_AC_CHIP_CN = re.compile(rb'className:(?P<cn>[$\w]+)\(`group/reference flex gap-2 rounded-lg px-2 py-1\.5 text-ui-base hover:bg-menu-hover`')
# ② 已发送消息组件里的那一处：e.botGroupSource?null:(0,$.jsx)(L$,{references:_,contentAlign:`end`}),
#    它前面不远是放胶囊的那一行（data-v4-user-input-attachment-pills）；同一组件里另有一处
#    children:(0,$.jsx)(L$,{references:_,contentAlign:`end`})}):null 是机器人分组来的消息用的，不动。
#    应用后：e.botGroupSource?null:(0,$.jsx)(__zlpAnnoCards,{references:_,contentAlign:`end`}),
_AC_USE_SITE = (rb'(?P<src>[$\w]+)\.botGroupSource\?null:\(0,%s\.jsx\)\((?P<chip>%s),'
                rb'\{references:(?P<refs>[$\w]+),contentAlign:`end`\}\)')
_AC_QUOTES_SITE = rb'children:\(0,%s\.jsx\)\(%s,\{references:%s,contentAlign:`end`\}\)\}\):null'


_AC_PATCHED_USE = re.compile(rb'\.botGroupSource\?null:\(0,[$\w]+\.jsx\)\(' + re.escape(AC_NAMES[0])
                             + rb',\{references:[$\w]+,contentAlign:`end`\}\)')
AC_ROW_TOKEN = b'"data-v4-user-input-attachment-pills":`true`'

class AsarError(Exception):
    """结构不符或无法安全完成：不写入，提示人工确认。"""


class HostWatchStorm:
    """补丁 12：目录监视服务遇到「被监视目录自身被删除」的事件风暴时，主动关闭该监视。

    落点固定是宿主主包 out/host/index.js。锚点按结构定位、名字从匹配里取；几处结构必须依次
    出现在路径解析函数登记名之后 window 字节内，否则视为形态不符、不应用。"""
    key = "watch-storm"
    patch = "watch-storm"
    title = "被监视目录删除后自动关闭监视"
    marker = b"/*zlp:watch-storm*/"
    exts = (".js",)
    path = HOST_BUNDLE
    check_syntax = True
    window = 3500          # 登记名之后，其余结构都应在这段范围内
    tail = b".zHit=__n}}"
    max_insert = 1500      # 插入段的最大长度（日志变量名等会变，留足余量）
    hit_window_ms = 2000   # 两次「指向目录自己」的事件相隔多久之内算风暴
    message = "监视目录自身被报为已删除（事件风暴），关闭 watcher【zlp:watch-storm】"

    @staticmethod
    def fingerprint(data):
        return all(token in data for token in FWS_TOKENS)

    def applied(self, data):
        """已应用 = 标记恰 1 处，且去掉插入段后能把官方原文原样再变成这份内容（插入段一字没被动过）。"""
        if data.count(self.marker) != 1:
            return False
        try:
            original = self._uninsert(data)
            return self.marker not in original and self.forward(original) == data
        except AsarError:
            return False

    def _locate(self, data):
        """定位并自证，返回 {resolve, logger, cleanup, emit, state, id, changed, pos}。"""
        heads = list(_FWS_RESOLVE.finditer(data))
        if len(heads) != 1:
            raise AsarError("目录监视服务的路径解析函数登记名命中 %d 处（应为 1）" % len(heads))
        head = heads[0]
        region_end = min(len(data), head.end() + self.window)

        def one(pattern, what, start):
            hits = list(pattern.finditer(data, start, region_end))
            if len(hits) != 1:
                raise AsarError("目录监视服务的%s命中 %d 处（应为 1）" % (what, len(hits)))
            return hits[0]

        log = one(_FWS_LOGGER, "日志变量", head.end())
        cleanup = one(_FWS_CLEANUP, "清理函数", log.end())
        emit = one(_FWS_EMIT, "事件发送函数", cleanup.end())
        table = re.escape(cleanup.group(4))
        # 事件回调头：(E,D)=>{let L=表.get(k);if(!L)return;let Y=解析(L.path,D);      组：1=E 2=D 3=L 4=k 5=Y
        head_re = re.compile(
            rb'\(([$\w]+),([$\w]+)\)=>\{let ([$\w]+)=' + table + rb'\.get\(([$\w]+)\);'
            rb'if\(!\3\)return;let ([$\w]+)=' + re.escape(head.group(1)) + rb'\(\3\.path,\2\);')
        cb = one(head_re, "事件回调头", emit.end())
        # 回调头之后的原文（插入点在这里）：
        #   Y?L.pendingChangedPaths.add(Y):L.hasUnknownChangedPath=!0,E==="rename"&&(L.sawRename=!0),g(k,L)}),表.set(k,{path:S.path,watcher:R,changeEmitter:P,
        Y, L, E, k = (re.escape(cb.group(n)) for n in (5, 3, 1, 4))
        tail_re = re.compile(
            Y + rb'\?' + L + rb'\.pendingChangedPaths\.add\(' + Y + rb'\):' + L + rb'\.hasUnknownChangedPath=!0,'
            + E + rb'==="rename"&&\(' + L + rb'\.sawRename=!0\),[$\w]+\(' + k + rb',' + L + rb'\)\}\),'
            + table + rb'\.set\(' + k + rb',\{path:[$\w]+\.path,watcher:[$\w]+,changeEmitter:[$\w]+,')
        if not tail_re.match(data, cb.end(), region_end):
            raise AsarError("目录监视服务的事件回调体形态异常")
        if data.find(b'"createFileWatcherService"', cb.end(), region_end) == -1:
            raise AsarError("目录监视服务的登记名不在事件回调之后")
        return {"resolve": head.group(1), "logger": log.group(3), "cleanup": cleanup.group(1),
                "emit": emit.group(1), "state": cb.group(3), "id": cb.group(4), "changed": cb.group(5),
                "pos": cb.end()}

    def pending(self, data):
        if self.marker in data or not self.fingerprint(data):
            return False
        try:
            self._locate(data)
            return True
        except AsarError:
            return False

    def _insert(self, loc):
        Y, L, k = loc["changed"], loc["state"], loc["id"]
        return (self.marker + b"if(" + Y + b"){var __n=Date.now(),__s=" + _FWS_NORM + b";"
                b"if(__s(" + Y + b")===__s(" + loc["resolve"] + b"(" + L + b'.path,"."))){'
                b"if(" + L + b".zHit&&__n-" + L + b".zHit<" + str(self.hit_window_ms).encode() + b"){try{"
                + loc["logger"] + b'.warn(void 0,"' + self.message.encode("ascii", "backslashreplace")
                + b'",{path:' + L + b".path})}catch(_){}"
                + loc["emit"] + b"(" + L + b",{changedPaths:new Set,hasUnknownChangedPath:!0,sawRename:!1}),"
                + loc["cleanup"] + b"(" + k + b");return}" + L + b".zHit=__n}}")

    def forward(self, data):
        if self.marker in data:
            raise AsarError("补丁 12 的标记已存在")
        loc = self._locate(data)
        new = data[:loc["pos"]] + self._insert(loc) + data[loc["pos"]:]
        if self._uninsert(new) != data:
            raise AsarError("正变换不可逆（内部错误）")
        return new

    def _uninsert(self, data):
        """纯逆变换：去掉插入段，不核对。标记不在、出现多次或结尾形态不符时抛 AsarError。"""
        count = data.count(self.marker)
        if count != 1:
            raise AsarError("补丁 12 标记命中 %d 处（应为 1）" % count)
        at = data.find(self.marker)
        end = data.find(self.tail, at)
        if end == -1 or end - at > self.max_insert:
            raise AsarError("补丁 12 插入段的结尾形态异常")
        return data[:at] + data[end + len(self.tail):]

    def backward(self, data):
        original = self._uninsert(data)
        # 还原出来的必须能原样再变回补丁版：否则标记虽然在了，插入段却不是本工具写的那一段
        if self.marker in original or self.forward(original) != data:
            raise AsarError("补丁 12 回滚结果与官方原文对不上（标记在，但插入段不是本工具写的）")
        return original


class PreviewWatch:
    """补丁 13：预览面板里打开的文件在磁盘上被修改后，自动重新读取（事件驱动，不轮询）。

    4.2.1 只给 PPTX 做了这件事：官方钩子监视文件所在目录，变更路径就是这个文件时让「刷新代号」+1。
    文本 / 代码 / Markdown、图片、音视频、PDF、Office 都没有——读完一次就不再读。本补丁在官方钩子前面
    插入一个同样写法的钩子：对 type 为 file 或 code-review 的预览条目监视其所在目录（非递归），
    变更路径就是这个文件（或路径不明）时，等 300 毫秒合并连续变化；事件无路径命中时再用 size+mtime
    指纹核实文件是否真的变了（防 Temp 目录的周期探针空刷），文件已删除则回到「重新载入」。然后把
    组件里五处「读取文件」的副作用（useEffect）的依赖表各加代号——代号一变就重跑、重新读盘。文本
    预览重读时按「保留现场门」决定要不要先清空旧内容、回顶部（门按实例记录，markdown 预览也保得住）。
    视图模式（预览 / 源码）、换行开关、批注都不动。锚点全部按结构定位，名字从匹配里取；任何一处命中数不为 1 都不应用。"""

    key = "preview-watch"
    patch = "preview-watch"
    title = "预览面板的文件被修改后自动刷新"
    marker = b"/*zlp:preview-watch*/"
    end_marker = b"/*end zlp:preview-watch*/"
    exts = (".js",)
    check_syntax = True
    component_window = 60000   # 官方钩子之后，预览面板组件应在这段范围内
    head_window = 2500         # 组件里取服务对象的那句之后，四个预览目标的定义应在这段范围内
    text_window = 800          # 四个目标之后，文本目标的定义应在这段范围内
    deps_window = 12000        # 取服务对象的那句之后，五处读取副作用都应在这段范围内
    intl_window = 1500         # 往前找 intl 变量的范围
    max_helper = 4000          # 插入的钩子函数（含首尾标记）的最大长度
    debounce_ms = 300          # 目录里连续变化时的合并等待
    message_reload = "预览文件已变化，刷新预览"
    message_gone = "预览文件已不存在，重新载入"
    message_fail = "监听预览文件所在目录失败"

    @staticmethod
    def fingerprint(data):
        return all(token in data for token in PW_TOKENS)

    def applied(self, data):
        """已应用 = 标记恰 1 处，且逆变换能把这份内容变回官方原文、再原样变回来（插入的内容一字没被动过）。"""
        if data.count(self.marker) != 1:
            return False
        try:
            original = self._uninsert(data)
            return (self.marker not in original and self.end_marker not in original
                    and PW_HELPER not in original and self.forward(original) == data)
        except AsarError:
            return False

    def _locate(self, data):
        """定位并自证。返回 {"names": 名字表, "helper_at": 钩子插入点, "call_at": 调用插入点,
        "head": (起, 止) 文本读取副作用的头, "deps": [五个依赖表的闭括号位置]}（位置都相对原文）。"""
        hooks = list(_PW_HOOK.finditer(data))
        if len(hooks) != 1:
            raise AsarError("官方 PPTX 文件监视钩子命中 %d 处（应为 1）" % len(hooks))
        hook = hooks[0]
        names = {name: hook.group(name) for name in ("pred", "norm", "hook", "react", "dirname", "log")}

        def one(pattern, what, start, end):
            hits = list(pattern.finditer(data, start, min(len(data), end)))
            if len(hits) != 1:
                raise AsarError("预览面板组件的%s命中 %d 处（应为 1）" % (what, len(hits)))
            return hits[0]

        head = one(_PW_COMPONENT_HEAD, "取服务对象的那句", hook.end(), hook.end() + self.component_window)
        names.update({name: head.group(name) for name in ("services", "entry", "fws", "fs", "mps", "rs")})
        intl = list(re.compile(rb'let\{intl:([$\w]+)\}=[$\w]+\(\),').finditer(
            data, max(0, head.start() - self.intl_window), head.start()))
        if not intl:
            raise AsarError("预览面板组件里找不到 intl 变量")
        names["intl"] = intl[-1].group(1)
        targets = one(_PW_TARGETS, "四个预览目标的定义", head.end(), head.end() + self.head_window)
        if targets.group("react") != names["react"] or targets.group("entry") != names["entry"]:
            raise AsarError("预览面板组件里 React 命名空间或条目变量前后不一致")
        names.update({name: targets.group(name) for name in ("image", "media", "pdf", "office")})
        # 官方钩子在组件里的那次调用：证明取到的确实是文件监视服务、「自定义读取来源」这个开关
        call = (re.escape(names["hook"]) + rb'\(\{filePath:' + re.escape(names["rs"])
                + rb'\?null:[$\w]+,fileWatcherService:' + re.escape(names["fws"]) + rb'\}\)')
        if len(re.findall(call, data[targets.end():targets.end() + self.text_window], re.DOTALL)) != 1:
            raise AsarError("预览面板组件里官方 PPTX 钩子的调用命中数不为 1")
        E, I, M, P, O = (re.escape(names[k]) for k in ("entry", "image", "media", "pdf", "office"))
        text = one(re.compile(
            rb'(?P<text>[$\w]+)=\(' + E + rb'\?\.type===`file`\|\|' + E + rb'\?\.type===`code-review`\)'
            rb'&&!' + I + rb'&&!' + P + rb'&&!' + O + rb'&&![$\w]+&&!' + M + rb'\?' + E + rb':null,'),
            "文本目标的定义", targets.end(), targets.end() + self.text_window)
        names["text"] = text.group("text")

        w0, w1 = head.end(), head.end() + self.deps_window
        T, Y = re.escape(names["text"]), re.escape(names["fs"])
        # 文本读取副作用的头：Oe.current={scrollHeight:0,scrollTop:0},w(null),E(!1),O(!1),ge(null),A(!!We),
        # De.current&&(De.current.scrollTop=0),We&&y.readTextFile({path:We.path,offset:0,
        thead = one(re.compile(
            rb'(?P<metrics>[$\w]+)\.current=\{scrollHeight:0,scrollTop:0\},(?P<setc>[$\w]+)\(null\),'
            rb'(?P<settl>[$\w]+)\(!1\),(?P<setpt>[$\w]+)\(!1\),(?P<seterr>[$\w]+)\(null\),(?P<setload>[$\w]+)\(!!' + T + rb'\),'
            rb'(?P<scroller>[$\w]+)\.current&&\((?P=scroller)\.current\.scrollTop=0\),(?=' + T + rb'&&' + Y
            + rb'\.readTextFile\(\{path:' + T + rb'\.path,offset:0,)'),
            "文本读取副作用的头", w0, w1)
        fs, intl, mps, entry = (names[k] for k in ("fs", "intl", "mps", "entry"))
        # 五处读取副作用的依赖表原文，以及各自的佐证（这个副作用里的读取调用）
        wanted = (
            ("文本", b"},[" + fs + b"," + names["text"] + b"," + intl + b"])", None),
            ("图片", b"},[" + fs + b"," + names["image"] + b"," + intl + b"])",
             b".readMediaPreview({path:" + names["image"] + b".path})"),
            ("音视频", b"},[" + intl + b"," + mps + b"," + names["media"] + b"])",
             b".prepare({path:" + names["media"] + b".path,expectedKind:" + names["media"] + b".kind})"),
            ("PDF", b"},[" + fs + b"," + names["pdf"] + b"," + intl + b"])", b"if(!" + names["pdf"] + b")return"),
            ("Office", b"},[" + fs + b"," + intl + b"," + names["office"] + b"," + entry + b"])",
             b".readBinaryPreview({path:" + entry + b".path})"),
        )
        deps, last = [], thead.end()
        for what, literal, proof in wanted:
            hits = [m.start() for m in re.compile(re.escape(literal)).finditer(data, w0, w1)]
            if len(hits) != 1:
                raise AsarError("预览面板组件里%s预览的读取副作用依赖表命中 %d 处（应为 1）" % (what, len(hits)))
            at = hits[0]
            if at < last or (proof and data.find(proof, last, at) == -1):
                raise AsarError("预览面板组件里%s预览的读取副作用形态或顺序异常" % what)
            deps.append(at + len(literal) - 2)   # 闭括号 ] 的位置
            last = at + len(literal)
        return {"names": names, "helper_at": hook.start(), "call_at": head.end(),   # 钩子插在判定函数的 function 关键字之前
                "head": (thead.start(), thead.end()),
                "head_names": dict({k: thead.group(k) for k in
                                    ("metrics", "setc", "settl", "setpt", "seterr", "setload", "scroller")},
                                   text=names["text"]),
                "deps": deps}

    def pending(self, data):
        if self.marker in data or self.end_marker in data or not self.fingerprint(data):
            return False
        try:
            self._locate(data)
            return True
        except AsarError:
            return False

    def _helper(self, names):
        """插入的钩子函数（一行）。locals 一律 __ 前缀，不会和压缩器排出来的名字撞。"""
        react, dirname, pred, norm, log = (names[k] for k in ("react", "dirname", "pred", "norm", "log"))
        ascii_ = lambda text: text.encode("ascii", "backslashreplace")   # 中文日志按包内习惯写成 \u 转义
        # JS 模板字符串里的两个反斜杠字节在运行时表示一个路径分隔符；显式拼接，避免 Python 转义层混淆。
        backslash = chr(92).encode("ascii")
        windows_path = b"__p.split(`/`).join(`" + backslash + backslash + b"`)"
        return (self.marker + b'function __zlpPW(__e,__t,__n,__f){'
                + b'let __p=!__n&&__t&&__e&&(__e.type===`file`||__e.type===`code-review`)&&typeof __e.path==`string`?__e.path:null,'
                + b'[__s,__a]=(0,' + react + b'.useState)({path:null,gen:0}),__k=(0,' + react + b'.useRef)(null);'
                + b'return(0,' + react + b'.useEffect)(()=>{if(!__p)return;'
                + b'let __d=!1,__i=null,__u=null,__c=null,__fp=null,__dir=' + dirname + b'(__p);'
        # stat 核实：目录事件不带文件名（宿主批量形状）时以 size+mtime 指纹判断文件是否真的变了，
        # 防止 Temp 目录的周期探针事件把预览冲刷（v2 闪动的根因）；文件已删除则回到「重新载入」状态
                + b'const confirm=async()=>{let st=null;try{st=await __f.stat({path:__p})}catch(_){st=null}'
                + b'if(__d)return"gone";'
                + b'const same=st&&__fp&&st.size===__fp.size&&st.mtimeMs===__fp.mtimeMs;__fp=st;'
                + b'return !st?"gone":same?"same":"changed"};'
                + b'confirm();'
                + b'__dir&&__t.watch({path:__dir}).then(({id:__w})=>{'
                + b'if(__d){__t.unwatch({id:__w});return}'
                + b'__i=__w,__u=__t.onDynamicChange(__w)(__v=>{if(!__zlpPW.p(__v,__p))return;'
                + b'__c&&clearTimeout(__c),__c=setTimeout(()=>{__c=null,'
                + b'confirm().then(kind=>{if(kind==="same")return;'
                + b'if(kind==="gone"){__a(__x=>({path:__p,gen:0})),' + log + b'.debug(`[PreviewFileWatch] ' + ascii_(self.message_gone)
                + b'`,{path:__p});return}'
                + b'__a(__x=>({path:__p,gen:__x.path===__p?__x.gen+1:1})),' + log + b'.debug(`[PreviewFileWatch] ' + ascii_(self.message_reload)
                + b'`,{path:__p,changedPath:__v.changedPath})})},' + str(self.debounce_ms).encode() + b')})})'
                + b'.catch(__x=>{__d||' + log + b'.warn(`[PreviewFileWatch] ' + ascii_(self.message_fail)
                + b'`,{path:__p,directoryPath:__dir,error:__x instanceof Error?__x.message:String(__x)})});'
                + b'return()=>{__d=!0,__c&&clearTimeout(__c),__u?.dispose(),__i!==null&&__t.unwatch({id:__i}).catch(()=>{})}'
                + b'},[__p,__t,__f]),__zlpPW.last=__k,__s.path===__p?__s.gen:0}'
        # 变更判定：批量 changedPaths 集合精确命中；逐事件 changedPath 归一比对；路径不明保守放行（confirm 的 stat 兜底）
                + b'__zlpPW.p=(__v,__p)=>{try{if(__v&&__v.changedPaths&&typeof __v.changedPaths.has===`function`){var __q=' + windows_path
                + b';return __v.changedPaths.has(__p)||__v.changedPaths.has(__q)}'
                + b'if(__v&&typeof __v.changedPath===`string`)return ' + norm + b'(__v.changedPath)===' + norm + b'(__p);'
                + b'return!0}catch(_){return!0}};'
        # 保留现场门：按实例记录（钩子渲染时把 useRef 存进 __zlpPW.last），不依赖滚动容器引用——
        # markdown 预览的渲染组件不接收滚动容器引用，按容器记录的旧版在此模式恒 false（v2 回顶的根因）
                + b'__zlpPW.k=(path,gen)=>{try{const keep=__zlpPW.last;if(!keep)return!1;const prev=keep.current,'
                + b'yes=!(!prev||prev.path!==path||prev.gen===gen||gen<=0);keep.current={path,gen};return yes}'
                + b'catch(_){return!1}};' + self.end_marker)

    def _edits(self, data, loc):
        """对原文的全部改动 [(位置, 原长, 新内容)]，互不重叠：插入钩子函数、插入钩子调用、
        五个依赖表各加代号、文本读取副作用的头换成「保留现场或按官方原样重置」。"""
        n, g = loc["names"], loc["head_names"]
        start, end = loc["head"]
        # 取服务对象那句以逗号结尾（let 串还在继续）：调用插在它后面，自己也要以逗号结尾
        edits = [(loc["helper_at"], 0, self._helper(n)),
                 (loc["call_at"], 0, PW_GEN + b"=" + PW_HELPER + b"(" + n["entry"] + b"," + n["fws"] + b"," + n["rs"] + b"," + n["fs"] + b"),")]
        for at in loc["deps"]:
            edits.append((at, 0, b"," + PW_GEN))
        # 头：__zlpPW.k(路径,代号)||(官方那几句),   保留现场对象由钩子在渲染时记进 __zlpPW.last
        edits.append((start, end - start,
                      PW_HELPER + b".k(" + g["text"] + b"?.path," + PW_GEN + b")||("
                      + data[start:end][:-1] + b"),"))
        return edits

    def forward(self, data):
        if self.marker in data or self.end_marker in data:
            raise AsarError("补丁 13 的标记已存在")
        loc = self._locate(data)
        new = data
        for at, length, replacement in sorted(self._edits(data, loc), reverse=True):
            new = new[:at] + replacement + new[at + length:]
        if self._uninsert(new) != data:
            raise AsarError("正变换不可逆（内部错误）")
        return new

    def _uninsert(self, data):
        """纯逆变换：去掉插入的内容，不核对。形态不符时抛 AsarError。"""
        count = data.count(self.marker)
        if count != 1:
            raise AsarError("补丁 13 标记命中 %d 处（应为 1）" % count)
        at = data.find(self.marker)
        stop = data.find(self.end_marker, at)
        if stop == -1 or stop - at > self.max_helper:
            raise AsarError("补丁 13 插入的钩子函数结尾形态异常")
        out = data[:at] + data[stop + len(self.end_marker):]
        heads = list(_PW_PATCHED_HEAD.finditer(out))
        if len(heads) != 1:
            raise AsarError("补丁 13 改写过的文本读取副作用的头命中 %d 处（应为 1）" % len(heads))
        h = heads[0]
        g = h.group
        out = (out[:h.start()]
               + g("metrics") + b".current={scrollHeight:0,scrollTop:0}," + g("setc") + b"(null)," + g("settl") + b"(!1),"
               + g("setpt") + b"(!1)," + g("seterr") + b"(null)," + g("setload") + b"(!!" + g("text") + b"),"
               + g("scroller") + b".current&&(" + g("scroller") + b".current.scrollTop=0),"
               + out[h.end():])
        calls = list(PW_HOOK_CALL.finditer(out))
        if len(calls) != 1:
            raise AsarError("补丁 13 的钩子调用命中 %d 处（应为 1）" % len(calls))
        out = out[:calls[0].start()] + out[calls[0].end():]
        tail = b"," + PW_GEN + b"]"
        if out.count(tail) != 5:
            raise AsarError("补丁 13 加进依赖表的代号命中 %d 处（应为 5）" % out.count(tail))
        out = out.replace(tail, b"]")
        # 只查补丁 13 自己的标识：同一个文件里还有别的补丁（补丁 8 的界面部分）的 __zlp 开头的变量，不能一起算进来
        if any(name in out for name in (PW_HELPER, PW_GEN, self.marker, self.end_marker)):
            raise AsarError("补丁 13 回滚后仍有补丁 13 的标识")
        return out

    def backward(self, data):
        original = self._uninsert(data)
        # 还原出来的必须能原样再变回补丁版：否则标记虽然在了，插入的内容却不是本工具写的那一份
        if self.forward(original) != data:
            raise AsarError("补丁 13 回滚结果与官方原文对不上（标记在，但插入的内容不是本工具写的）")
        return original

    def upgrade(self, data):
        """显式原位升级唯一旧版：只由 _uninsert 校验并拆除旧落点，不要求旧段与当前规则往返一致。"""
        original = self._uninsert(data)
        if not self.pending(original):
            raise AsarError("补丁 13 旧段拆除后未回到可识别的官方形态，拒绝升级")
        return self.forward(original)


class ImmGuideUI:
    """补丁 8 的界面部分：Ctrl+Shift+Enter 发送 =「立即引导」。

    三处改动都在界面主包里（键处理、带修饰键提交的回调、运行时命令的组装），见 IG_UI_* 处的说明。
    标记的寿命：键处理处记时间戳；带修饰键提交处只在 3 秒内认它；命令组装处用掉即清，且只认 sendText；
    任何别的 Enter 组合一进来就先清标记——发送半路被打断时不会把「立即」错标到下一条普通消息上。
    任何一处锚点命中数不为 1 都不应用。"""

    key = "imm-guide-ui"
    patch = "imm-guide-ui"
    title = "Ctrl+Shift+Enter 发送 = 立即引导（打断当前输出）"
    marker = b"/*zlp:imm-guide-key*/"
    markers = (b"/*zlp:imm-guide-key*/", b"/*zlp:imm-guide-submit*/", b"/*zlp:imm-guide-cmd*/")
    exts = (".js",)
    check_syntax = True
    ttl_ms = 3000          # 标记从按键到命令组装之间的最长寿命
    prefix = b"zlpig-"     # 命令号前缀；运行时那一半只认它
    window = 1600          # 键钩子开头之后，Enter 命令回调应在这段范围内
    flag = b"globalThis.__zlpIG"
    submit_text = b"/*zlp:imm-guide-submit*/(globalThis.__zlpIG&&Date.now()-globalThis.__zlpIG<%d)?\"guide\":" % ttl_ms

    @staticmethod
    def fingerprint(data):
        return all(token in data for token in IG_UI_TOKENS)

    def applied(self, data):
        """已应用 = 三个标记各恰 1 处，且逆变换能把这份内容变回官方原文、再原样变回来。"""
        if any(data.count(m) != 1 for m in self.markers):
            return False
        try:
            original = self._uninsert(data)
            return not any(m in original for m in self.markers) and IG_UI_FLAG not in original and self.forward(original) == data
        except AsarError:
            return False

    def _locate(self, data):
        """定位并自证，返回三处改动的位置与名字。"""
        heads = list(IG_KEY_HEAD.finditer(data))
        if len(heads) != 1:
            raise AsarError("输入框的 Enter 键钩子命中 %d 处（应为 1）" % len(heads))
        head = heads[0]
        end = min(len(data), head.end() + self.window)
        handlers = list(IG_KEY_HANDLER.finditer(data, head.end(), end))
        if len(handlers) != 1:
            raise AsarError("Enter 命令的回调开头命中 %d 处（应为 1）" % len(handlers))
        handler = handlers[0]
        subs = [s for s in IG_KEY_SUBMIT.finditer(data, handler.end(), end)
                if s.group("mod") == head.group("mod") and s.group("text") == handler.group("text")
                and s.group("ed") == handler.group("ed")]
        if len(subs) != 1:
            raise AsarError("Enter 命令的回调里「带修饰键提交」那句命中 %d 处或名字对不上（应为 1）" % len(subs))
        submits = list(IG_SUBMIT.finditer(data))
        if len(submits) != 1:
            raise AsarError("带修饰键提交的回调命中 %d 处（应为 1）" % len(submits))
        cmds = list(IG_CMD.finditer(data))
        if len(cmds) != 1:
            raise AsarError("运行时命令的组装函数命中 %d 处（应为 1）" % len(cmds))
        return {"head": head, "handler": handler, "sub": subs[0], "submit": submits[0], "cmd": cmds[0]}

    def pending(self, data):
        if any(m in data for m in self.markers) or IG_UI_FLAG in data or not self.fingerprint(data):
            return False
        try:
            self._locate(data)
            return True
        except AsarError:
            return False

    def _edits(self, data, loc):
        """三处改动 [(位置, 原长, 新内容)]，互不重叠。"""
        hd, h, sub, sm, cm = loc["head"], loc["handler"], loc["sub"], loc["submit"], loc["cmd"]
        g = lambda m, k: m.group(k)
        ev, text, ed, mod = g(h, "ev"), g(h, "text"), g(h, "ed"), g(hd, "mod")
        # ① 插在「这个组合被设成换行 → 交还给默认行为」那句之后（快捷键归类结果还在作用域里）：
        #    用户在设置里把 Ctrl+Shift+Enter 绑给了「发送消息」或「输入框换行」→ 本补丁不介入，交给官方处理；
        #    否则 Ctrl+Shift+Enter = 立即引导，条件与官方的带修饰键提交一致（没被禁用、有回调、有内容），
        #    走的也是官方那句提交（FZ(回调(文本))&&RZ(编辑器)），只是多记一个时间戳。
        kind = g(h, "kind")
        key_insert = (self.marker + b"try{if(!(" + ev + b".ctrlKey||" + ev + b".metaKey)||" + ev + b".altKey||!" + ev
                      + b".shiftKey||" + kind + b"!=null)" + self.flag + b"=0;else if(!" + g(hd, "sdis") + b"&&" + mod
                      + b"&&!!(" + text + b".trim()||" + g(hd, "allow") + b")){" + ev + b".preventDefault();" + self.flag
                      + b"=Date.now();return " + g(sub, "fz") + b"(" + mod + b"(" + text + b"))&&" + g(sub, "rz") + b"(" + ed
                      + b"),!0}}catch(_){}")
        # ② 投递方式：标记在 → guide；否则照官方
        at = data.index(b"," + g(sm, "nr") + b"(void 0,void 0,void 0,", sm.start("cb")) + len(b"," + g(sm, "nr") + b"(void 0,void 0,void 0,")
        if data[at:at + len(g(sm, "fm")) + 1] != g(sm, "fm") + b"?":
            raise AsarError("带修饰键提交的回调里投递方式那句形态异常")
        # ③ 命令号：标记在、是 sendText、还在寿命内 → 加前缀并清标记
        arg, gen = g(cm, "arg"), g(cm, "gen")
        cmd_new = (b"commandId:/*zlp:imm-guide-cmd*/" + self.flag + b"&&" + arg + b'.type==="sendText"&&Date.now()-' + self.flag
                   + b"<" + str(self.ttl_ms).encode() + b"?(" + self.flag + b"=0," + json.dumps(self.prefix.decode()).encode() + b")+" + gen + b"():" + gen + b"()")
        cmd_at = cm.start("gen") - len(b"commandId:")
        if data[cmd_at:cm.end("gen") + 2] != b"commandId:" + gen + b"()":
            raise AsarError("运行时命令的组装函数里命令号那句形态异常")
        return [(h.end(), 0, key_insert), (at, 0, self.submit_text), (cmd_at, cm.end("gen") + 2 - cmd_at, cmd_new)]

    def forward(self, data):
        if any(m in data for m in self.markers) or IG_UI_FLAG in data:
            raise AsarError("补丁 8 界面部分的标记已存在")
        edits = self._edits(data, self._locate(data))
        new = data
        for at, length, replacement in sorted(edits, reverse=True):
            new = new[:at] + replacement + new[at + length:]
        if self._uninsert(new) != data:
            raise AsarError("正变换不可逆（内部错误）")
        return new

    def _uninsert(self, data):
        """纯逆变换：去掉三处插入的内容，不核对。形态不符时抛 AsarError。"""
        for m in self.markers:
            if data.count(m) != 1:
                raise AsarError("补丁 8 界面部分的标记 %s 命中 %d 处（应为 1）" % (m.decode(), data.count(m)))
        out = data
        # ①
        form = re.compile(
            re.escape(self.marker) + rb'try\{if\(!\(([$\w]+)\.ctrlKey\|\|\1\.metaKey\)\|\|\1\.altKey\|\|!\1\.shiftKey\|\|([$\w]+)!=null\)' + re.escape(self.flag)
            + rb'=0;else if\(!([$\w]+)&&([$\w]+)&&!!\(([$\w]+)\.trim\(\)\|\|([$\w]+)\)\)\{\1\.preventDefault\(\);' + re.escape(self.flag)
            + rb'=Date\.now\(\);return ([$\w]+)\(\4\(\5\)\)&&([$\w]+)\(([$\w]+)\),!0\}\}catch\(_\)\{\}')
        hits = list(form.finditer(out))
        if len(hits) != 1:
            raise AsarError("补丁 8 界面部分的键处理插入段形态异常")
        out = out[:hits[0].start()] + out[hits[0].end():]
        # ②
        if out.count(self.submit_text) != 1:
            raise AsarError("补丁 8 界面部分的投递方式插入段命中 %d 处（应为 1）" % out.count(self.submit_text))
        out = out.replace(self.submit_text, b"", 1)
        # ③
        form = re.compile(
            rb'commandId:/\*zlp:imm-guide-cmd\*/' + re.escape(self.flag) + rb'&&([$\w]+)\.type==="sendText"&&Date\.now\(\)-' + re.escape(self.flag)
            + rb'<(\d+)\?\(' + re.escape(self.flag) + rb'=0,("[$\w-]+")\)\+([$\w]+)\(\):\4\(\)')
        hits = list(form.finditer(out))
        if len(hits) != 1 or hits[0].group(2) != str(self.ttl_ms).encode() or hits[0].group(3) != json.dumps(self.prefix.decode()).encode():
            raise AsarError("补丁 8 界面部分的命令号插入段形态异常")
        out = out[:hits[0].start()] + b"commandId:" + hits[0].group(4) + b"()" + out[hits[0].end():]
        if IG_UI_FLAG in out or b"zlpig-" in out:
            raise AsarError("补丁 8 界面部分回滚后仍有补丁的标识")
        return out

    def backward(self, data):
        original = self._uninsert(data)
        if self.forward(original) != data:
            raise AsarError("补丁 8 界面部分回滚结果与官方原文对不上（标记在，但插入的内容不是本工具写的）")
        return original


class AnnoCards:
    """补丁 17：已发送消息上的注释直接摊开显示。

    官方把一条消息携带的注释全部折进「N 条注释」胶囊，原文和评论只有鼠标悬浮才看得到；只发了注释、
    没写别的字时，整条消息就只有这个胶囊。本补丁在界面主包里加三个函数，并把「已发送消息」组件里
    那一处的胶囊换成卡片列表：每条注释一张卡片（原文灰字、带左侧竖线、默认 3 行，点一下展开全文；
    评论完整显示），靠右排；超过 limit 条先显示 limit 条，其余收在「展开其余 N 条」后面。
    原文是否被截断靠量元素高度判断（截断时 scrollHeight 大于 clientHeight），面板变宽变窄会重新量。
    不动的：胶囊组件本身、输入框里的待发列表、机器人分组来的消息上的胶囊、任务列表里的预览、
    原文上的下划线标记。锚点全部按结构定位，名字从匹配里取；任何一处命中数不为 1 都不应用。"""

    key = "anno-cards"
    patch = "anno-cards"
    title = "已发送消息上的注释直接摊开显示（原文 + 评论）"
    marker = AC_MARKER
    end_marker = AC_END_MARKER
    exts = (".js",)
    check_syntax = True
    limit = 3              # 一条消息默认显示几张卡片
    body_window = 4000     # 胶囊组件头之后，三处佐证应在这段范围内
    near_window = 2500     # 要换掉的那一处胶囊前后，放胶囊的那一行与另一处胶囊应在这段范围内
    max_block = 6000       # 插入的三个函数（含首尾标记）的最大长度

    # 插入的三个函数（各占一行）。locals 一律 __ 前缀，不会和压缩器排出来的名字撞。
    # @REACT@ React 命名空间、@JSX@ jsx 运行时、@CN@ 类名合并函数、@HOOK@ 取界面语言的钩子、@LIMIT@ 默认显示张数。
    # 补丁自己的两句文案按界面语言二选一（中文 / 英文）；来源类型的文案用官方现成的 chat.selections.type.*。
    _TEMPLATE = (
        "function __zlpAnnoCards(e){let __l=@HOOK@().locale,__zh=/^zh/i.test(__l||``),[__all,__setAll]=(0,@REACT@.useState)(!1),__r=e.references;"
        "if(!__r||__r.length===0)return null;let __rest=__r.length-@LIMIT@;"
        "return(0,@JSX@.jsxs)(`div`,{\"data-zlp-anno-cards\":`true`,className:`flex w-full min-w-0 flex-col items-end gap-1.5`,children:["
        "(__all?__r:__r.slice(0,@LIMIT@)).map((__x,__k)=>(0,@JSX@.jsx)(__zlpAnnoCard,{reference:__x,zh:__zh},__x.id??__k)),"
        "__rest>0?(0,@JSX@.jsx)(`button`,{type:`button`,\"data-zlp-anno-more\":`true`,\"aria-expanded\":__all,"
        "className:`rounded-md text-ui-sm text-icon-blue hover:underline`,onClick:()=>__setAll(!__all),"
        "children:__all?__zh?`收起`:`Show less`:__zh?`展开其余 ${__rest} 条`:`Show ${__rest} more`}):null]})}\n"
        "function __zlpAnnoCard({reference:e,zh:__zh}){let{intl:__i}=@HOOK@(),__c=typeof e.comment==`string`?e.comment.trim():``,"
        "__k=e.contentType&&e.contentType!==`assistant`?__i.messages?.[`chat.selections.type.${e.contentType}`]:null,"
        "__t=typeof e.text==`string`?e.text:``,"
        "__s=[typeof __k==`string`?__k:null,typeof e.agent==`string`?e.agent:null].filter(Boolean).join(` · `);"
        "return(0,@JSX@.jsxs)(`div`,{\"data-zlp-anno-card\":e.id??void 0,"
        "className:`flex max-w-full min-w-0 flex-col gap-1 rounded-xl border border-border bg-surface px-3 py-2 text-ui-base`,children:["
        "__t?(0,@JSX@.jsx)(__zlpAnnoQuote,{text:__t,zh:__zh}):null,"
        "__c?(0,@JSX@.jsx)(`div`,{\"data-zlp-anno-comment\":`true`,className:`whitespace-pre-wrap break-words text-foreground`,children:__c}):null,"
        "__s?(0,@JSX@.jsx)(`div`,{className:`text-ui-sm text-foreground-subtlest`,children:__s}):null]})}\n"
        "function __zlpAnnoQuote({text:e,zh:__zh}){let[__open,__setOpen]=(0,@REACT@.useState)(!1),[__more,__setMore]=(0,@REACT@.useState)(!1),"
        "__ref=(0,@REACT@.useRef)(null);"
        "return(0,@REACT@.useEffect)(()=>{let __e=__ref.current;if(__open||!__e||typeof ResizeObserver>`u`)return;"
        "let __m=()=>__setMore(__e.scrollHeight>__e.clientHeight+1),__o=new ResizeObserver(__m);return __o.observe(__e),()=>__o.disconnect()},[__open,e]),"
        "(0,@JSX@.jsxs)(`div`,{className:`flex min-w-0 flex-col gap-0.5`,children:["
        "(0,@JSX@.jsx)(`div`,{ref:__ref,title:e,onClick:__more?()=>__setOpen(!__open):void 0,"
        "className:@CN@(`whitespace-pre-wrap break-words border-l-2 border-border pl-2 text-foreground-subtle`,!__open&&`line-clamp-3`,__more&&`cursor-pointer`),"
        "children:e}),"
        "__more?(0,@JSX@.jsx)(`button`,{type:`button`,\"data-zlp-anno-toggle\":`true`,\"aria-expanded\":__open,"
        "className:`self-end rounded-md text-ui-sm text-icon-blue hover:underline`,onClick:()=>__setOpen(!__open),"
        "children:__open?__zh?`收起`:`Show less`:__zh?`展开`:`Show more`}):null]})}")

    @staticmethod
    def fingerprint(data):
        return all(token in data for token in AC_TOKENS)

    def applied(self, data):
        """已应用 = 两个标记各恰 1 处，且逆变换能把这份内容变回官方原文、再原样变回来。"""
        if data.count(self.marker) != 1 or data.count(self.end_marker) != 1:
            return False
        try:
            original = self._uninsert(data)
            return (not any(name in original for name in AC_NAMES) and self.marker not in original
                    and self.end_marker not in original and self.forward(original) == data)
        except AsarError:
            return False

    def _locate(self, data):
        """定位并自证。返回 {"names": 名字表, "insert_at": 组件插入点, "use": (起, 止) 要换掉的胶囊组件名}（位置都相对原文）。"""
        heads = list(_AC_CHIP_HEAD.finditer(data))
        if len(heads) != 1:
            raise AsarError("注释胶囊组件的头命中 %d 处（应为 1）" % len(heads))
        head = heads[0]
        names = {name: head.group(name) for name in ("chip", "hook", "react")}
        end = min(len(data), head.end() + self.body_window)

        def one(pattern, what):
            hits = list(pattern.finditer(data, head.end(), end))
            if len(hits) != 1:
                raise AsarError("注释胶囊组件里%s命中 %d 处（应为 1）" % (what, len(hits)))
            return hits[0]

        one(_AC_CHIP_PROOF, "「N 条注释」胶囊的标记")
        names["jsx"] = one(_AC_CHIP_JSX, "jsx 运行时").group("jsx")
        names["cn"] = one(_AC_CHIP_CN, "类名合并函数").group("cn")
        jsx, chip = re.escape(names["jsx"]), re.escape(names["chip"])
        uses = list(re.compile(_AC_USE_SITE % (jsx, chip)).finditer(data))
        if len(uses) != 1:
            raise AsarError("已发送消息组件里要换掉的那一处胶囊命中 %d 处（应为 1）" % len(uses))
        use = uses[0]
        near = (max(0, use.start() - self.near_window), min(len(data), use.end() + self.near_window))
        # 佐证：这是已发送消息组件里放胶囊的那一行；同一组件里另一处胶囊（机器人分组来的消息用的）原样留着
        if data.rfind(AC_ROW_TOKEN, near[0], use.start()) == -1:
            raise AsarError("要换掉的那一处胶囊前面找不到放胶囊的那一行")
        quotes = _AC_QUOTES_SITE % (jsx, chip, re.escape(use.group("refs")))
        if len(re.compile(quotes).findall(data, near[0], near[1])) < 1:
            raise AsarError("已发送消息组件里另一处胶囊（机器人分组来的消息用的）不在要换的那一处附近")
        return {"names": names, "insert_at": head.start(), "use": (use.start("chip"), use.end("chip"))}

    def pending(self, data):
        if (any(name in data for name in AC_NAMES) or self.marker in data or self.end_marker in data
                or not self.fingerprint(data)):
            return False
        try:
            self._locate(data)
            return True
        except AsarError:
            return False

    def _block(self, names):
        block = self._TEMPLATE
        for key, value in names.items():
            block = block.replace("@" + key + "@", value.decode("ascii") if isinstance(value, bytes) else value)
        if "@" in block:
            raise AsarError("补丁 17 的组件模板里还有没替换的占位符（内部错误）")
        return self.marker + block.encode("utf8") + self.end_marker

    def _edits(self, data, loc):
        """对原文的全部改动 [(位置, 原长, 新内容)]，互不重叠：胶囊组件前插入三个函数、把那一处胶囊的组件名换掉。"""
        n = loc["names"]
        names = {"REACT": n["react"], "JSX": n["jsx"], "CN": n["cn"], "HOOK": n["hook"], "LIMIT": str(self.limit)}
        start, end = loc["use"]
        return [(loc["insert_at"], 0, self._block(names)), (start, end - start, AC_NAMES[0])]

    def forward(self, data):
        if any(name in data for name in AC_NAMES) or self.marker in data or self.end_marker in data:
            raise AsarError("补丁 17 的标记已存在")
        loc = self._locate(data)
        new = data
        for at, length, replacement in sorted(self._edits(data, loc), reverse=True):
            new = new[:at] + replacement + new[at + length:]
        if self._uninsert(new) != data:
            raise AsarError("正变换不可逆（内部错误）")
        return new

    def _uninsert(self, data):
        """纯逆变换：去掉插入的三个函数、把组件名换回官方的胶囊组件，不核对。形态不符时抛 AsarError。"""
        if data.count(self.marker) != 1 or data.count(self.end_marker) != 1:
            raise AsarError("补丁 17 的标记命中数不为 1")
        at = data.find(self.marker)
        stop = data.find(self.end_marker, at)
        if stop == -1 or stop - at > self.max_block:
            raise AsarError("补丁 17 插入的组件结尾形态异常")
        out = data[:at] + data[stop + len(self.end_marker):]
        uses = list(_AC_PATCHED_USE.finditer(out))
        if len(uses) != 1:
            raise AsarError("补丁 17 换掉的那一处胶囊命中 %d 处（应为 1）" % len(uses))
        heads = list(_AC_CHIP_HEAD.finditer(out))
        if len(heads) != 1:
            raise AsarError("补丁 17 回滚时注释胶囊组件的头命中 %d 处（应为 1）" % len(heads))
        use = uses[0]
        chip = heads[0].group("chip")
        start = use.start() + use.group(0).index(AC_NAMES[0])
        out = out[:start] + chip + out[start + len(AC_NAMES[0]):]
        # 只查补丁 17 自己的标识：同一个文件里还有别的补丁的 __zlp 开头的变量，不能一起算进来
        if any(name in out for name in AC_NAMES) or self.marker in out or self.end_marker in out:
            raise AsarError("补丁 17 回滚后仍有补丁 17 的标识")
        return out

    def backward(self, data):
        original = self._uninsert(data)
        # 还原出来的必须能原样再变回补丁版：否则标记虽然在了，插入的内容却不是本工具写的那一份
        if self.forward(original) != data:
            raise AsarError("补丁 17 回滚结果与官方原文对不上（标记在，但插入的内容不是本工具写的）")
        return original





# ---------- 注册表与计划层 ----------
# config 键命名与 patch_units.CONFIG_PREFIX 同空间；缺省关（引擎/界面文件改动按 AGENTS.md
# 原则 5 须显式 true 才启用，配置缺失/损坏视为关——与运行时单元 cron-title 同口径）。

class AsarUnit:
    """asar 内单元的注册表条目：zcode-local-patches 单元实例 + 开关键 + 定位方式。"""

    def __init__(self, unit, config_key, default=False, desc_zh=""):
        self.unit = unit
        self.key = unit.key
        self.config_key = config_key
        self.default = default
        self.desc_zh = desc_zh

    def enabled(self, flags):
        return flags.get(self.config_key) is True

    def locate(self, asar_path):
        """目标 entry 路径：固定 path 直取；无 path 的按指纹扫 out/renderer/assets/（恰 1 个命中）。"""
        fixed = getattr(self.unit, "path", None)
        if fixed:
            return fixed
        hits = []
        for path, data in asar_iter_asset_files(asar_path):
            if self.unit.fingerprint(data):
                hits.append(path)
        if len(hits) != 1:
            raise LookupError("%s 指纹命中 %d 个文件（应为 1）" % (self.key, len(hits)))
        return hits[0]


ASAR_UNIT_REGISTRY = (
    AsarUnit(HostWatchStorm(), "enhance_patch_watch_storm",
             desc_zh="目录被删除后自动关闭监视，不让事件风暴占满一个核"),
    AsarUnit(PreviewWatch(), "enhance_patch_preview_watch",
             desc_zh="预览面板里打开的文件被修改后约半秒自动刷新"),
    AsarUnit(ImmGuideUI(), "enhance_patch_imm_guide",
             desc_zh="Ctrl+Shift+Enter 发出的消息立即生效（界面半，与运行时半开关联动）"),
    AsarUnit(AnnoCards(), "enhance_patch_anno_cards",
             desc_zh="已发送消息上的注释直接摊开成卡片显示，不再只画胶囊"),
)


def _has_any_marker(unit, data):
    markers = list(getattr(unit, "markers", ()) or ())
    for attr in ("marker", "end_marker"):
        value = getattr(unit, attr, None)
        if value:
            markers.append(value)
    return any(m in data for m in markers)


def asar_units_status(asar_path, flags=None, log=None):
    """check 用只读状态：逐单元 applied/absent/unavailable/disabled 与目标 entry。"""
    say = log or (lambda msg: None)
    from pathlib import Path as _P
    if not _P(asar_path).is_file():
        return {"present": False, "units": {}}
    if flags is None:
        import patch_install
        flags = patch_units_read_flags()
    report = {"present": True, "units": {}}
    for item in ASAR_UNIT_REGISTRY:
        enabled = item.enabled(flags)
        try:
            entry = item.locate(asar_path)
            data = asar_entry_bytes(asar_path, entry)
            status = "applied" if item.unit.applied(data) else ("unavailable" if not item.unit.fingerprint(data) else "absent")
            info = {"status": status, "enabled": enabled, "entry": entry}
        except Exception as error:
            info = {"status": "unknown", "enabled": enabled, "detail": str(error)}
        report["units"][item.key] = info
    return report


def _asar_syntax_runner(asar_path):
    import os
    try:
        import patch_install
        exe = patch_install.ui_element_exe_for(patch_install.zcode_exe_for(Path(asar_path)))
        if exe and patch_install._safe_is_file(exe):
            return str(exe), dict(os.environ, ELECTRON_RUN_AS_NODE="1")
    except Exception:
        pass
    import shutil
    node = shutil.which("node")
    return (node, dict(os.environ)) if node else (None, {})


def syntax_ok(original, patched, asar_path):
    """用 ZCode 自带 Electron（Node 模式）或 PATH 上的 node 对改写后的 .mjs 做 --check。

    改写后通过解析、或原文件本身也过不了同一解析器、或本机无可用解析器时不拦截；只有
    原文件能过而改写后过不了才抛 AsarError（与来源工具 syntax_ok 同口径）。"""
    import os
    import subprocess
    from runtime_lock import bounded_tempdir
    runner, env = _asar_syntax_runner(asar_path)
    if not runner:
        return True
    detail = ""
    with bounded_tempdir(prefix="zusage-asar-syntax-") as tmpdir:
        rcs = []
        for label, blob in (("original", original), ("patched", patched)):
            tmp = os.path.join(tmpdir, label + ".mjs")
            with open(tmp, "wb") as stream:
                stream.write(blob)
            try:
                proc = subprocess.run([runner, "--check", tmp], capture_output=True, text=True,
                                      timeout=60, env=env)
            except (OSError, subprocess.SubprocessError):
                return True
            rcs.append(proc.returncode)
            if label == "patched" and proc.returncode != 0:
                detail = (proc.stderr or "").strip()[:200]
    if rcs[1] != 0 and rcs[0] == 0:
        raise AsarError("改写后的文件语法检查未通过，放弃写入：%s" % detail)
    return True


def check_asar_unit_applicable(asar_path, key, enabled=True):
    """只读校验某 asar 单元的开关目标是否可在当前归档上达成（供 enhance-apply --only 预检）。"""
    if not enabled:
        return True, ""
    item = next((it for it in ASAR_UNIT_REGISTRY if it.key == key), None)
    if item is None:
        return False, "unknown asar unit: %s" % key
    try:
        if not Path(asar_path).is_file():
            return False, "app.asar 不存在"
        entry = item.locate(asar_path)
        original = asar_entry_bytes(asar_path, entry)
        unit = item.unit
        if unit.applied(original):
            return True, ""
        if _has_any_marker(unit, original):
            if callable(getattr(unit, "upgrade", None)):
                # 支持原位升级（upgrade）的单元：结构完整的旧版段可在下次换包升级到当前规则，
                # 预检口径与 asar_units_plan 的 enabled=True 分支保持一致；残缺段由 upgrade 抛错走下方 except
                planned = unit.upgrade(original)
                if unit.check_syntax:
                    syntax_ok(original, planned, asar_path)
                return True, ""
            return False, "%s 标记不完整或插入段形态异常，需人工确认" % key
        patched = unit.forward(original)
        if unit.check_syntax:
            syntax_ok(original, patched, asar_path)
        return True, ""
    except Exception as error:
        return False, "%s" % error


def _load_owned_map(record_path):
    if not record_path:
        return {}
    try:
        data = json.loads(Path(record_path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if not isinstance(data, dict):
        return {}
    return {k: v for k, v in data.items() if isinstance(k, str) and isinstance(v, str)}


def _write_owned_map(record_path, mapping):
    if not record_path:
        return
    import os
    from runtime_lock import bounded_mkstemp
    target = Path(record_path)
    if not mapping and not target.exists():
        return
    if mapping == _load_owned_map(record_path) and target.exists():
        return
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = bounded_mkstemp(prefix=target.name + ".", dir=str(target.parent))
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as stream:
                json.dump(mapping, stream, ensure_ascii=False, sort_keys=True)
            os.replace(tmp, target)
        except Exception:
            try:
                os.unlink(tmp)
            except OSError:
                pass
            raise
    except OSError:
        # 归属记录写失败时宁可下次把补丁当外部补丁保留（少剥），绝不因记录失败误剥外部补丁
        pass


def asar_units_plan(asar_path, flags=None, remove_only=False, log=None, record_path=None):
    """计算 asar 单元的重打包修改表。只读归档、不写归档本身——modify 表由 patch_install
    的 install / supplement / remove 流程并入原子替换；开关变更在下次安装 / 更新时生效。

    返回 {"entries": {归档内路径: 新字节}, "report": {单元 key: {...}}, "present": bool}。
    entries 只收录相对当前归档原字节确有变化的条目；开关关闭或卸载时仅撤除本模块自己写入
    （record_path 归属表内有登记）的补丁，外部工具预先打好的同名补丁原样保留。"""
    say = log or (lambda msg: None)
    if not Path(asar_path).is_file():
        return {"entries": {}, "report": {}, "present": False}
    if flags is None:
        flags = patch_units_read_flags()
    owned_before = _load_owned_map(record_path)
    # 归属表跟随「归档里实际还在」的字节：只有当前归档已无该补丁（was_applied=False，说明换包已生效
    # 或被官方升级覆盖）才清除旧归属；仅仅在计划表里排了剥离但归档尚未换包时绝不能提前删归属，
    # 否则换包失败（磁盘满/权限）后下一次运行会把本模块未剥净的补丁误当外部补丁永久保留。
    owned_next = dict(owned_before)
    entries = {}
    report = {}
    try:
        with open(asar_path, "rb") as stream:
            header, _base = read_header_raw(stream)
    except (OSError, ValueError, struct.error) as error:
        return {"entries": {}, "report": {}, "present": False, "error": str(error)}

    for item in ASAR_UNIT_REGISTRY:
        enabled = False if remove_only else item.enabled(flags)
        info = {"enabled": enabled, "ok": False, "status": "absent", "detail": None,
                "was_applied": False, "owned_by_us": False}
        report[item.key] = info
        try:
            entry = item.locate(asar_path)
            node = lookup_node(header, entry)
            if node is None or "files" in node or node.get("unpacked") or "link" in node:
                raise LookupError("%s 目标 entry 不在归档内或为外置/链接项" % item.key)
            original = asar_entry_bytes(asar_path, entry)
        except (LookupError, KeyError, ValueError, OSError) as error:
            info["detail"] = "skip-unknown: %s" % error
            say("[asar-units] %s: %s" % (item.key, info["detail"]))
            continue

        unit = item.unit
        was_applied = unit.applied(original)
        has_marker = _has_any_marker(unit, original)
        # 支持原位升级（upgrade）的单元：旧段尚在归档里（待升级或待剥离）时不提前删归属，
        # 换包未生效或失败重试时仍需凭归属区分自有旧段与外部旧段；标记真正不在归档里才清归属
        can_upgrade = callable(getattr(unit, "upgrade", None))
        if not was_applied and not (can_upgrade and has_marker):
            owned_next.pop(item.key, None)
        recorded = owned_before.get(item.key) == entry
        owned = recorded and was_applied
        info["was_applied"] = was_applied
        info["owned_by_us"] = owned

        # 当前规则往返不自洽但带标记：结构完整的旧版段（_uninsert 能还原官方原文且落点自洽）按开关升级/剥离；
        # 其余残缺标记保持原 unknown 跳过口径，不强行增删
        old_upgraded = None
        if not was_applied and has_marker and can_upgrade:
            try:
                cand = unit.upgrade(original)
                if unit.applied(cand):
                    old_upgraded = cand
            except AsarError:
                old_upgraded = None

        if not was_applied and has_marker and old_upgraded is None:
            info["status"] = "unknown"
            info["ok"] = False
            info["detail"] = "skip-unknown: 标记在但插入段不自洽或只来了一部分，保留原样"
            say("[asar-units] %s: %s" % (item.key, info["detail"]))
            continue

        try:
            if enabled:
                if was_applied:
                    planned = original
                    info["detail"] = "no change (kept existing applied)"
                elif old_upgraded is not None:
                    planned = old_upgraded
                    info["detail"] = "planned upgrade: %s" % entry
                else:
                    planned = unit.forward(original)
                    if planned == original:
                        raise AsarError("正变换未产生变化（内部错误）")
                    info["detail"] = "planned apply: %s" % entry
                if planned != original and unit.check_syntax:
                    syntax_ok(original, planned, asar_path)
                info["status"] = "applied"
                info["ok"] = unit.applied(planned)
                if info["ok"] and (owned or (not was_applied and (old_upgraded is None or recorded))):
                    # 只有从非已应用状态由本模块 forward 出来的，或本来就由本模块持有（含原位升级自有旧段）的，才记归属；
                    # 外部工具的旧段升级后不记归属，关闭/卸载时仍不代剥
                    owned_next[item.key] = entry
            else:
                if was_applied and owned:
                    planned = unit.backward(original)
                    if planned != original and unit.check_syntax:
                        syntax_ok(original, planned, asar_path)
                    info["detail"] = "planned remove: %s" % entry
                    info["status"] = "absent" if not unit.applied(planned) else "applied"
                    info["ok"] = not unit.applied(planned)
                elif old_upgraded is not None and recorded:
                    # 本模块写入并登记的旧版段：关闭开关或卸载时按 _uninsert 精确剥离（upgrade 已自证可还原官方原文）
                    planned = unit._uninsert(original)
                    if planned != original and unit.check_syntax:
                        syntax_ok(original, planned, asar_path)
                    info["detail"] = "planned remove old-version: %s" % entry
                    info["status"] = "absent"
                    info["ok"] = unit.pending(planned) and not unit.applied(planned)
                elif old_upgraded is not None and not recorded:
                    # 归属表无记录的外部工具旧段：关闭/卸载不代外部工具拆段
                    planned = original
                    info["status"] = "unknown"
                    info["ok"] = True
                    info["detail"] = "external old-version (kept)"
                else:
                    planned = original
                    info["status"] = "applied" if was_applied else (
                        "unavailable" if not unit.fingerprint(original) else "absent")
                    info["ok"] = True
                    info["detail"] = ("external-applied (kept)" if was_applied else "no change")
        except Exception as error:
            planned = original
            info["status"] = "absent"
            info["ok"] = False
            info["detail"] = "skip-unknown: %s" % error

        if planned != original:
            entries[entry] = planned
        say("[asar-units] %s: %s" % (item.key, info["detail"]))

    _write_owned_map(record_path, owned_next)
    return {"entries": entries, "report": report, "present": True}


def patch_units_read_flags():
    """读取运行时 config（复用 patch_units 的目录序）。"""
    import patch_units
    return patch_units._read_flags(None)
