"""Build data/sdm.json for Alaska 2026 Senate District M from the Dominion CVR export.

Usage:  python3 data/prep.py [path/to/CVR_Export]   (default: ./CVR_Export)

Output: sdm.json w/ one record per distinct ballot ranking: rank and how many ballots are identical.
Then checks the result against known official numbers in official_sdm.json.
"""
import glob
import json
import os
import sys
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
CVR = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "..", "CVR_Export")
CONTEST = "Senate District M"
KEYS = {"Berry, Ryan": "B", "Tilton, Cathy L.": "T", "Chesbro, Patricia R.": "C", "Vrvilo, Zane": "V"}
NAMES = {"B": "Ryan Berry", "T": "Cathy Tilton", "C": "Patricia Chesbro", "V": "Zane Vrvilo"}


def load(name):
    return json.load(open(os.path.join(CVR, name)))["List"]


contest = next(c for c in load("ContestManifest.json") if c["Description"] == CONTEST)
CID, NRANKS = contest["Id"], contest["NumOfRanks"]
cand_key = {}  # manifest id -> short key; write-ins are absent and therefore dropped (unresolved write-ins are excluded)
for c in load("CandidateManifest.json"):
    if c["ContestId"] == CID and c["Type"] != "WriteIn":
        cand_key[c["Id"]] = KEYS[c["Description"]]


# ---- 1. Read every ballot, reduce this contest to a tuple of 5 rank cells --------------------------
def rank_cell(ids):
    keys = sorted({cand_key[i] for i in ids if i in cand_key})
    return "" if not keys else keys[0] if len(keys) == 1 else "O"


patterns = Counter()
for path in sorted(glob.glob(os.path.join(CVR, "CvrExport_*.json"))):
    for session in json.load(open(path))["Sessions"]:
        version = session.get("Modified") or session["Original"]
        for card in version["Cards"]:
            for c in card["Contests"]:
                if c["Id"] != CID:
                    continue
                by_rank = defaultdict(list)
                for m in c["Marks"]:
                    if m["IsVote"]:
                        by_rank[m["Rank"]].append(m["CandidateId"])
                patterns[tuple(rank_cell(by_rank[r]) for r in range(1, NRANKS + 1))] += 1


# ---- 2. Tabulate with Alaska's rules -----------------------------------------------------------------
def status(ranks, alive):
    """Where this ballot counts, given the candidates still in the race."""
    skips, ranked_any = 0, False
    for cell in ranks:
        if cell == "":
            skips += 1
            if skips >= 2 and ranked_any:
                return "X"
            continue
        if cell == "O":
            return "O"
        ranked_any, skips = True, 0
        if cell in alive:
            return cell
    return "X" if ranked_any else "-"


alive = set(NAMES)
rounds, paths = [], {p: [] for p in patterns}
while True:
    tally = Counter()
    for p, n in patterns.items():
        s = status(p, alive)
        paths[p].append(s)
        tally[s] += n
    votes = {k: tally[k] for k in NAMES}
    continuing = sum(votes[k] for k in alive)
    rnd = {"round": len(rounds) + 1, "votes": votes, "continuing": continuing,
           "blanks": tally["-"], "exhausted": tally["X"], "overvotes": tally["O"]}
    rounds.append(rnd)
    leader = max(alive, key=votes.get)
    # Alaska keeps eliminating until two candidates remain ("perform elimination transfer in last round").
    if len(alive) <= 2:
        rnd["elected"] = leader
        break
    loser = min(alive, key=votes.get)
    rnd["eliminated"] = loser
    alive.discard(loser)

out = {
    "contest": CONTEST,
    "election": "Alaska 2026 General Election (November 3, 2026)",
    "source": "Dominion cast vote record export (CVR_Export), tabulated by data/prep.py",
    "candidates": [{"key": k, "name": NAMES[k]} for k in ["B", "T", "C", "V"]],
    "rounds": rounds,
    "patterns": sorted(({"ranks": list(p), "n": n, "path": paths[p]} for p, n in patterns.items()),
                       key=lambda d: -d["n"]),
}
with open(os.path.join(HERE, "sdm.json"), "w") as f:
    json.dump(out, f, separators=(",", ":"))

# ---- 3. Compare with the official report -------------------------------------------------------------
official = json.load(open(os.path.join(HERE, "official_sdm.json")))["rounds"]
print(f"{sum(patterns.values())} ballots, {len(patterns)} distinct rankings -> data/sdm.json")
print(f"{'':10}" + "".join(f"{k:>16}" for k in ["B", "T", "C", "V", "continuing", "exhausted", "overvotes", "blanks"]))
for ours, theirs in zip(rounds, official):
    row = [(ours["votes"][k], theirs["votes"][k]) for k in "BTCV"]
    row += [(ours[k], theirs[k]) for k in ["continuing", "exhausted", "overvotes", "blanks"]]
    print(f"round {ours['round']:<4}" + "".join(f"{f'{a} ({a - b:+d})':>16}" for a, b in row))
assert len(rounds) == len(official), "round count differs from the official report"
assert all(o.get("eliminated") == t.get("eliminated") for o, t in zip(rounds, official)), "elimination order differs"
assert rounds[-1]["elected"] == official[-1]["elected"], "winner differs"
print("(our count, difference from official) - winner and elimination order match")
