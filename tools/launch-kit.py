"""Build the offline Mac preview guide and self-contained static download site."""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import re
import zipfile

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / 'docs'
VERSION = json.loads((ROOT / 'package.json').read_text())['version']
NAME = f'TurnPerch-{VERSION}'
ZIP = NAME + '-macOS-arm64.zip'
MOVIE = NAME + '-Demo.mp4'
ICON = 'data:image/svg+xml;base64,' + base64.b64encode((DOCS / 'logo.svg').read_bytes()).decode()
CSS = (DOCS / 'flock.css').read_text()
JS = (DOCS / 'flock.js').read_text()

def demo():
    source = (DOCS / 'index.html').read_text()
    source = re.sub(r'<meta property="og:image".*?>', '', source)
    for old, new in [
        ('img-src \'self\' file:;', 'img-src data:;'),
        ('"logo.svg"', f'"{ICON}"'),
        ('<link rel="stylesheet" href="flock.css">', f'<style>{CSS} #links{{display:none!important}}</style>'),
        ('<script src="flock.js"></script>', f'<script>{JS}</script>'),
        ('https://github.com/Stooooooop/turnperch/releases/tag/v0.5.1', '#intro'),
        ('https://github.com/Stooooooop/turnperch', '#intro'),
        ("tr('Download TurnPerch','下载 TurnPerch')", "tr('Back to top','回到顶部')"),
        ('const bridge = window.webkit?.messageHandlers?.turnperch;', 'const bridge = null;'),
        ("let zh = (new URLSearchParams(location.search).get('lang') || navigator.language).startsWith('zh');",
         'let zh = DEMO_LANGUAGE;')
    ]:
        if old not in source:
            raise ValueError('Sample changed, review ' + old)
        source = source.replace(old, new)
    return json.dumps(source, ensure_ascii=False).replace('<', chr(92) + 'u003c')

STATES = [
    ('waiting', '等你处理|Needs input', '提问或审批需要你确认。先回到原工具看清请求内容。|A question or approval needs attention. Review it in the original tool.'),
    ('running', '运行中|Running', '最近的记录显示任务还在进行。可以先做别的。|Recent events indicate that work is still underway.'),
    ('done', '本轮结束|Turn ended', '一轮回复结束了。检查改动和测试结果，再决定是否已完成。|The agent finished a turn. Check the changes and tests before calling it a success.'),
    ('stopped', '已中断|Interrupted', '检查是否取消、报错或触发额度限制。|Check for cancellation, errors or usage limits.'),
    ('unread', '查看更新|Check updates', 'Work 出现未读记录或运行信号消失。打开会话确认结果。|Work shows an unread item or no longer signals activity. Open the chat to check.'),
    ('quiet', '暂无动静|Quiet', '日志长时间没有新信号。命令可能还在跑，重启前先核对。|No recent signal. A long command may still be running, so check before restarting.')
]

def questions(checksum, site):
    where = ('使用页首的下载按钮。|Use the download button at the top of this page.' if site else
             '使用与这份指南一同提供的 Mac 安装包。|Use the Mac archive provided alongside this guide.')
    items = [
        ('如何校验安装包？|How can I check the archive?',
         f'[[{where}]] [[在下载目录执行以下命令，对比完整的 SHA-256 值。|Run this command in the download folder and compare the entire SHA-256 value.]]</p><p><code>shasum -a 256 {ZIP}</code></p><p><code>{checksum}</code>'),
        ('系统提示无法验证开发者，怎么办？|What if macOS can’t verify the developer?',
         '[[只有在确认来源可信、校验一致且了解风险后，才能考虑按 Apple 指引到「系统设置 → 隐私与安全性」查看「仍要打开」选项。对来源有疑虑就停止安装。无需关闭系统安全保护。|Only if you trust the source, have verified the checksum and understand the risk, follow Apple’s guidance on Open Anyway in System Settings → Privacy &amp; Security. If in doubt, stop. Keep system protections enabled.]]'),
        ('打开后没看到小鸟？|Why is the desktop strip missing?',
         '[[点菜单栏小鸟，进入「设置」，打开「桌面小鸟」，关闭「极简」，退出示例。查看「历史」是否已读。再在原工具发起新一轮任务，打开「监控来源 → 重新检测」。安装了工具也可能还没有可读的本机记录。|Open the menu bar panel. Enable desktop birds, disable Focus, leave the demo and check History for reviewed items. Start a new turn and rescan in Sources. Installed tools may not yet have readable local events.]]'),
        ('记录放在自定义目录怎么办？|Where do I add custom paths?',
         '[[在「监控来源」选中工具并点「添加位置」。请选择记录所在位置，如 Codex 的 sessions、Claude Code 的 projects、Work 的 codex.db 或 OpenCode 的 opencode.db。Antigravity 两端只支持自动检测。默认每 5 秒扫描一次，回看 24 小时。|Choose a source and add its data location, such as Codex sessions, Claude Code projects, Work codex.db or OpenCode opencode.db. Both Antigravity sources are auto-detected only. The default scan runs every five seconds with a 24-hour lookback.]]'),
        ('点了只显示详情，或会话打不开？|Why did a click show details or fail to load?',
         '[[右键查看来源。回原工具确认账号、项目和会话仍可用，必要时复制标题查找。终端进程退出、多个标签无法区分或缺少权限时，可能只显示详情。升级后若无法定位 Antigravity，请核对新版的「辅助功能」权限。只做监测无需授予「辅助功能」或「自动化」权限。|Right-click for details. Check the original account, project and session, or copy the title to search. An exited process, ambiguous tabs or denied permission may limit navigation. If Antigravity navigation stops after an update, check Accessibility for the new build. Monitoring alone needs neither Accessibility nor Automation.]]'),
        ('会读什么？如何保护隐私？|Which data stays on my Mac?',
         '[[正常启动时会按当前设置读取本机记录，首次选择完成前就可能开始。解析的日志可能含会话文本。部分来源只读数据库元数据。TurnPerch 不上传会话，也不修改智能体配置。打开原客户端后，该客户端可能联网。仅想看演示可直接用本页。|Normal startup may read local records before you finish choosing sources. Logs may include text. Some sources use database metadata only. TurnPerch does not upload sessions or edit agent settings. A client you open may use the network. Try this page for a sample-only experience.]]</p><p>[[共享屏幕前开启「隐私」。它仅隐藏 TurnPerch 界面内的名称，点击后仍可能打开原应用。请勿公开导出文件、原始日志或配置。|Enable Privacy before screen sharing. It hides names inside TurnPerch only. Opening a session may expose the original app. Keep exports, logs and settings private.]]'),
        ('如何退出、升级或移除？|How do I quit, update or remove it?',
         '[[右键菜单栏图标并点「退出」。升级时替换应用，卸载时将应用移到废纸篓。显示偏好和本机数据会保留。|Right-click the menu bar icon and quit first. Replace the app to update or move it to Trash to uninstall. Preferences and local data remain.]]</p><p><code>~/.turnperch/sources.json</code> [[含来源与明文路径，|stores source choices and plain-text paths.]] <code>~/.turnperch/state.json</code> [[含编号、别名和已读等本机标记。移走前请先备份。|stores codes, nicknames and review history. Back up these files before moving them.]]')
    ]
    return ''.join('<details' + (' id="verify"' if i == 0 else '') +
                   f'><summary>[[{title}]]</summary><p>{body}</p></details>' for i, (title, body) in enumerate(items))

def page(site, checksum):
    template = (ROOT / 'tools' / 'launch-page.html').read_text()
    movie = (f'<details><summary>[[观看 20 秒演示（英文，静音）|Watch the 20-second demo (silent)]]</summary>'
             f'<video controls muted playsinline preload="none" style="width:100%;height:auto;border-radius:12px" src="{MOVIE}"></video>'
             '<p>[[虚构任务演示了同项目内两场 Codex 会话、Claude 的提问，以及结果已读后撤销。|Sample sessions show two Codex runs in one project, a Claude question and how to undo a review.]]</p></details>')
    template = template.replace('@@MOVIE@@', movie if site else '').replace('@@MEDIA@@', "media-src 'self' file:;" if site else '')
    if VERSION not in template:
        raise ValueError('Review preview version and signing notes first')
    action = (f'<a class="btn main" download href="{ZIP}">↓ [[下载 Mac 版|Download for Mac]]</a>' if site else
              '<a class="btn" href="#install">[[安装指南 ↓|Install guide ↓]]</a>')
    states = ''.join(f'<div><div class="value"><span data-state="{key}"></span><strong>[[{title}]]</strong></div><p>[[{body}]]</p></div>'
                     for key, title, body in STATES)
    template = template.replace('@@ACTION@@', action).replace('@@STATES@@', states).replace('@@FAQ@@', questions(checksum, site))
    template = re.sub(r'\[\[([^\[\]]+?)\|([^\[\]]+?)\]\]', r'<span lang="zh-CN">\1</span><span lang="en">\2</span>', template)
    if '[[' in template:
        raise ValueError('Check language pairs')
    for key, value in {
        'ICON': ICON, 'FLOCKCSS': CSS, 'FLOCKJS': JS, 'DEMO': demo(), 'TRYCLASS': '' if site else 'main',
        'AUTO': " || (!new URLSearchParams(location.search).has('lang') && !navigator.language.startsWith('zh'))" if site else ''
    }.items():
        template = template.replace(f'@@{key}@@', value)
    if re.search('@@[A-Z]+@@', template):
        raise ValueError('Unresolved token')
    return template

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path, help='Output directory containing the tested, versioned Mac zip')
    folder = parser.parse_args().folder
    package = folder / ZIP
    checksum = hashlib.sha256(package.read_bytes()).hexdigest()
    (folder / (NAME + '-Guide.html')).write_text(page(False, checksum), encoding='utf-8')
    if not (folder / MOVIE).is_file():
        raise FileNotFoundError(MOVIE)
    with zipfile.ZipFile(folder / (NAME + '-Site.zip'), 'w', compression=zipfile.ZIP_DEFLATED) as output:
        output.writestr('index.html', page(True, checksum))
        output.writestr('SHA256SUMS.txt', f'{checksum}  {ZIP}\n')
        output.write(package, ZIP, compress_type=zipfile.ZIP_STORED)
        output.write(folder / MOVIE, MOVIE, compress_type=zipfile.ZIP_STORED)
        for member in output.infolist():
            member.external_attr = 0o100644 << 16
    print('Created guide + site for', package.name, checksum)

if __name__ == '__main__':
    main()
