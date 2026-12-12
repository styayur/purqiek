import json, zipfile, re
from pathlib import Path
from html.parser import HTMLParser
def local(url):
    return not re.match(r'^(?:[a-z]+:|//)',url.strip(),re.I)
class References(HTMLParser):
    def handle_starttag(self,tag,items):
        attrs=dict(items)
        if tag=="meta" and attrs.get("http-equiv","").lower()=="content-security-policy":
            row["htmlCsp"].append(attrs.get("content"))
        if tag=="script":
            assert attrs.get("src")
        if tag in {"script","img","link","font","iframe","embed","object","source"}:
            for name in ["src","href","data"]:
                if name in attrs:
                    assert local(attrs[name])
                    row["localReferences"].append(attrs[name])
        assert not any(k.startswith("on") for k in attrs)
result=[]
for arcname in sorted(Path("release/candidate").glob("*.zip")):
    if "cli" in arcname.name: continue
    row={"archive":arcname.name,"htmlCsp":[],"localReferences":[],"jsFindings":{}}
    with zipfile.ZipFile(arcname) as archive:
        for name in archive.namelist():
            if name.endswith(".html"):References().feed(archive.read(name).decode())
            if name=="manifest.json":
                row["extensionCsp"]=json.loads(archive.read(name))["content_security_policy"]
                assert row["extensionCsp"]["extension_pages"]=="script-src 'self'; object-src 'self'"
            if name.endswith(".js"):
                text=archive.read(name).decode()
                row["jsFindings"][name]={k:len(re.findall(pat,text)) for k,pat in {
                    "dynamicCode":r"\b(?:eval|Function)\s*\(",
                    "literalRemoteImport":r"""(?:import\(|from\s*)['"](?:https?:)?//""",
                    "fetchCall":r"\bfetch\s*\(",
                    "beaconOrSocket":r"\b(?:sendBeacon|WebSocket)\s*\("}.items()}
            if name.endswith(".css"):assert not re.search(r"""(?:@import|url\()\s*['"]?(?:https?:)?//""",archive.read(name).decode(),re.I)
    result.append(row)
print(json.dumps(result,indent=2))
