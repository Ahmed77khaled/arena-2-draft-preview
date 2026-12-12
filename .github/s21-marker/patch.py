"""D-76: change only the stale builtSlides metadata, with exact hash guards."""
import hashlib
import json
import pathlib
import sys

directory, manifest_path, output_path = map(pathlib.Path, sys.argv[1:])
source = "76ae8767a9f593f1b6238bf8c484934d92fbf9a9"
marker_path = "final-shield-review/draft-source.json"
old_hash = "fed776cdd5939c00e6e39290af72c4bbb1b13f471516e1dd782486c46e86caa9"
new_hash = "76a87c1f5dcdc662d7bf51f446e7425c0e2562b35d9816a781fc615a5ed82505"
def sha(data):
    return hashlib.sha256(data).hexdigest()
def hashes():
    out = {}
    for p in directory.rglob("*"):
        assert not p.is_symlink(), p
        if p.is_file():
            out[p.relative_to(directory).as_posix()] = sha(p.read_bytes())
    return out
manifest = json.loads(manifest_path.read_text())
assert manifest["source"] == source
assert len(manifest["files"]) == 117 and len(manifest["replacement"]) == 15
assert len(manifest["routes"]) == 9
prior = {f["path"]: f["sha256"] for f in manifest["files"] + manifest["replacement"]}
assert len(prior) == 132 and hashes() == prior
assert prior[marker_path] == old_hash
marker = directory / marker_path
data = json.loads(marker.read_bytes())
assert data["sha"] == source and data["lastSlide"] == 24 and data["closingCard"] is True
assert data["builtSlides"] == list(range(1,20)) + [22,23,24]
data["builtSlides"] = list(range(1,25))
corrected = (json.dumps(data, indent=2) + "\n").encode()
assert sha(corrected) == new_hash
marker.write_bytes(corrected)
expected = dict(prior, **{marker_path: new_hash})
assert hashes() == expected
assert sum(prior[p] != expected[p] for p in prior) == 1
manifest["previousStable"] = manifest["replacement"]
manifest["replacement"] = [dict(f, sha256=new_hash) if f["path"] == marker_path else f for f in manifest["replacement"]]
manifest["changedFiles"] = [marker_path]
manifest["metadataCorrection"] = "D-76: builtSlides 1..24; all other files unchanged"
output_path.write_text(json.dumps(manifest, indent=2) + "\n")
print("D-76: exactly one JSON marker changed; 131 other files byte-identical; 24 builtSlides.")
