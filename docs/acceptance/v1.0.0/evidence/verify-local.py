from pathlib import Path
import hashlib, json, tarfile, zipfile, sys, re
if not __debug__: raise RuntimeError("Enable Python assertions")
Path("test-results").mkdir(exist_ok=True)
root = Path("release/candidate")
checks = {}
def sha(b):
    return hashlib.sha256(b).hexdigest()
def check_name(name, seen):
    assert "\\" not in name and ":" not in name and not name.startswith("/")
    assert all(p and p not in {".", ".."} and p[-1] not in " ." for p in name.split("/"))
    assert name.casefold() not in seen
    seen.add(name.casefold())
def compare(source, content):
    assert not source.is_symlink()
    assert source.read_bytes() == content, str(source)
for line in (root / "SHA256SUMS.txt").read_text().splitlines():
    expected, name = line.split("  ")
    assert re.fullmatch("[a-z0-9.-]+", name)
    asset = root / name
    assert sha(asset.read_bytes()) == expected
    seen = set()
    if name.endswith(".zip"):
        with zipfile.ZipFile(asset) as z:
            assert z.testzip() is None
            target = "dist/extension" if "extension" in name else "site" if "website" in name else "dist-web" if "-web-" in name else None
            for row in z.infolist():
                check_name(row.filename, seen)
                assert ((row.external_attr >> 16) & 0o170000) != 0o120000
                contents = z.read(row)
                if target:
                    compare(Path(target) / row.filename, contents)
                else:
                    assert row.filename in ["zakruor.js","README.md","LICENSE","CHANGELOG.md"]
                    compare(Path("apps/cli/dist-bin/zakruor.js") if row.filename=="zakruor.js" else Path(row.filename), contents)
                    if row.filename=="zakruor.js":
                        p = Path("test-results/rc-extracted")
                        p.mkdir(exist_ok=True)
                        entry = p / "zakruor.js"
                        if entry.exists(): compare(entry, contents)
                        else:
                            with entry.open("xb") as cli: cli.write(contents)
                if row.filename=="manifest.json":
                    m = json.loads(contents)
                    assert m["host_permissions"]==[] and sorted(m["permissions"])==["activeTab","scripting","sidePanel","storage"]
            if target:
                assert set(z.namelist()) == {p.relative_to(target).as_posix() for p in Path(target).rglob("*") if p.is_file()}
            else:
                assert len(seen)==4
    else:
        with tarfile.open(asset) as archive:
            for member in archive:
                check_name(member.name, seen)
                assert member.isfile() and member.name.startswith("package/")
                item = member.name[8:]
                assert item.startswith(("dist/","schemas/")) or item in {"LICENSE","package.json","README.md","CHANGELOG.md"}
                consume = archive.extractfile(member).read()
                if item == "package.json": assert json.loads(consume) == json.loads(Path(item).read_bytes())
                else: compare(Path(item), consume)
            assert "package/dist/index.js" in seen
    checks[name] = dict(sha256=expected, bytes=asset.stat().st_size, entries=len(seen))
assert len(checks)==(3 if Path("schemas").is_dir() else 2)
result = dict(origin="local candidate build", python=sys.version.split()[0], files=checks, byteComparison=True, pathChecks=True)
Path("test-results/candidate-assets.json").write_text(json.dumps(result, indent=2)+"\n")
print(json.dumps(result))
