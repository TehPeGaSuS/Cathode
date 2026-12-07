#!/usr/bin/env python3
"""Build js/commands.json (usage hints for the /command popup) from the
docs WeeChat generates itself:

    weechat-headless --dir /tmp/wc-doc --doc-gen /tmp/wc-doc/out
    python3 tools/gen-commands.py /tmp/wc-doc/out > js/commands.json

--doc-gen only exists in the headless binary, and it documents the plugins
that binary was built with, so build it with the scripting plugins, spell
and otr enabled.
"""
import json
import re
import sys
from pathlib import Path

MAX_SYNTAX_LINES = 8

def commands(adoc):
    out = {}
    lines = adoc.read_text(encoding='utf-8').splitlines()
    i = 0
    while i < len(lines):
        m = re.match(r'\[\[command_([a-z0-9]+)_(.+)\]\]$', lines[i])
        if not m:
            i += 1
            continue
        plugin, name = m.group(1), m.group(2)
        desc = re.sub(r'^\* `\+.*?\+`: ', '', lines[i + 1]).strip()
        # Syntax: from the "----" fence to the first blank line
        j = i + 2
        while j < len(lines) and lines[j] != '----':
            j += 1
        syntax = []
        j += 1
        while j < len(lines) and lines[j].strip() and lines[j] != '----':
            syntax.append(lines[j].rstrip())
            j += 1
        if len(syntax) > MAX_SYNTAX_LINES:
            syntax = syntax[:MAX_SYNTAX_LINES] + ['…']
        # Two plugins can share a name (irc and xfer both have /me): keep
        # the first one, which is the one IRC users mean
        out.setdefault(name, {'p': plugin, 'd': desc, 's': syntax})
        i = j
    return out

def aliases(adoc):
    out = {}
    for line in adoc.read_text(encoding='utf-8').splitlines():
        m = re.match(r'\| /(\S+) \| (.+?) \| ', line)
        if m:
            out[m.group(1)] = m.group(2)
    return out

def main():
    d = Path(sys.argv[1])
    data = {
        'commands': commands(d / 'autogen_user_commands.en.adoc'),
        'aliases':  aliases(d / 'autogen_user_default_aliases.en.adoc'),
    }
    json.dump(data, sys.stdout, ensure_ascii=False, separators=(',', ':'), sort_keys=True)
    sys.stdout.write('\n')

if __name__ == '__main__':
    main()
