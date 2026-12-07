// Ballot statuses in drawing order: candidates, then Overvote and eXhausted.
const ORDER = ["B", "T", "C", "V", "O", "X"];
const CANDIDATES = ["B", "T", "C", "V"];
const LABEL = {
    B: "Berry",
    T: "Tilton",
    C: "Chesbro",
    V: "Vrvilo",
    O: "Overvote",
    X: "Exhausted",
    "-": "Blank",
};
const formatCount = d3.format(","),
    formatPercent = d3.format(".1%");
const cssVar = (name) =>
    getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const color = (key) => cssVar(`--c-${key}`);
const tooltip = d3.select("#tip");
function showTip(event, html) {
    tooltip.html(html).style("display", "block");
    const box = tooltip.node().getBoundingClientRect();
    const left = Math.min(event.clientX + 14, innerWidth - box.width - 8);
    const top =
        event.clientY + 14 + box.height > innerHeight
            ? event.clientY - box.height - 10
            : event.clientY + 14;
    tooltip.style("left", left + "px").style("top", top + "px");
}
const hideTip = () => tooltip.style("display", "none");

// Animation timing for one step forward, shared so the two charts move together.
const TIMING = { flag: 500, fly: 1100, stagger: 260, collapse: 650 };
const STEP_MS =
    TIMING.flag + TIMING.fly + 4 * TIMING.stagger + TIMING.collapse + 900; // Play: time per round

// Fit the two charts into the viewport below the header and controls.
function fitViz() {
    const viz = document.getElementById("viz");
    if (matchMedia("(max-width: 900px)").matches) {
        viz.style.height = "";
        return;
    }
    const top = viz.getBoundingClientRect().top + scrollY; // distance from the top of the page
    viz.style.height = Math.max(420, innerHeight - top - 12) + "px";
}
addEventListener("resize", fitViz); // registered first, so the charts measure the new size

Promise.all([d3.json("data/sdm.json"), d3.json("data/official_sdm.json")]).then(
    ([data, official]) => {
        fitViz();
        const NUM_ROUNDS = data.rounds.length;
        // A pattern is one exact ranking, with `n` ballots that ranked exactly that way
        // and `path`: the status of those ballots in each round.
        const patterns = data.patterns
            .map((pattern, index) => ({ ...pattern, index }))
            .filter((pattern) => pattern.path[0] !== "-"); // drop ballots that ranked no one in this race

        // One object per ballot; both charts read from this array.
        // x/y is where the dot is drawn now; it animates from fromX/fromY to toX/toY after `delay` ms.
        const ballots = [];
        patterns.forEach((pattern) => {
            for (let copy = 0; copy < pattern.n; copy++)
                ballots.push({
                    index: ballots.length,
                    pattern,
                    x: 0,
                    y: 0,
                    fromX: 0,
                    fromY: 0,
                    toX: 0,
                    toY: 0,
                    delay: 0,
                });
        });

        // ---------------------------------------------------------------- shared state
        // A selection is a set of ballots: { mask: Uint8Array (1 = highlighted), count, label }.
        // `pinned` is kept until cleared; `preview` comes from hovering and wins while it lasts.
        const state = { round: 0, pinned: null, preview: null };
        const roundListeners = [],
            selectionListeners = [];
        const activeSelection = () => state.preview || state.pinned;
        const hint = d3.select("#sel-status").html();

        function selectWhere(predicate, label) {
            const mask = new Uint8Array(ballots.length);
            let count = 0;
            for (const ballot of ballots)
                if (predicate(ballot)) {
                    mask[ballot.index] = 1;
                    count++;
                }
            return count ? { mask, count, label } : null;
        }
        function selectionChanged() {
            const selection = activeSelection();
            d3.select("#sel-status")
                .classed("hint", !selection)
                .html(
                    selection
                        ? `Highlighted: <b>${formatCount(selection.count)}</b> ballots, ${selection.label}`
                        : hint,
                );
            d3.select("#sel-clear").property("hidden", !state.pinned);
            selectionListeners.forEach((listener) => listener());
        }
        const pin = (selection) => {
            state.pinned = selection;
            state.preview = null;
            selectionChanged();
        };
        const preview = (selection) => {
            state.preview = selection;
            selectionChanged();
        };
        d3.select("#sel-clear").on("click", () => pin(null));
        addEventListener("keydown", (event) => {
            if (event.key === "Escape") pin(null);
        });

        function setRound(round) {
            const prev = state.round;
            state.round = round;
            updateRoundUI(round);
            if (prev !== round)
                roundListeners.forEach((listener) => listener(prev, round));
        }
        function updateRoundUI(round) {
            d3.selectAll(".controls button[data-round]").attr(
                "aria-pressed",
                function () {
                    return +this.dataset.round === round;
                },
            );
            d3.selectAll(".round-note").classed("active", function () {
                return +this.dataset.round === round;
            });
        }
        d3.selectAll(".controls button[data-round]").on("click", function () {
            stopPlay();
            setRound(+this.dataset.round);
        });
        let playTimer = null;
        function stopPlay() {
            if (playTimer) {
                clearTimeout(playTimer);
                playTimer = null;
                d3.select("#play").text("▶ Play");
            }
        }
        d3.select("#play").on("click", () => {
            if (playTimer) return stopPlay();
            d3.select("#play").text("❚❚ Pause");
            const tick = () => {
                if (state.round >= NUM_ROUNDS - 1) return stopPlay();
                setRound(state.round + 1);
                playTimer = setTimeout(tick, STEP_MS);
            };
            if (state.round >= NUM_ROUNDS - 1) {
                setRound(0);
                playTimer = setTimeout(tick, 1500);
            } else tick();
        });

        function describeBallot(pattern) {
            const ranks = pattern.ranks
                .map(
                    (key, rank) =>
                        `${rank + 1}. ${key === "" ? "<span style='opacity:.6'>(blank)</span>" : LABEL[key]}`,
                )
                .join("<br>");
            const path = pattern.path
                .map((status, round) => `R${round + 1} ${LABEL[status]}`)
                .join(" → ");
            return (
                `${ranks}<br><br><b>${formatCount(pattern.n)}</b> ballot${pattern.n > 1 ? "s" : ""} ranked exactly this way<br>` +
                `<span style="opacity:.75">${path}</span><br><span style="opacity:.75">Click to highlight them</span>`
            );
        }
        const rankingLabel = (pattern) =>
            "ranked " +
            pattern.ranks
                .filter(Boolean)
                .map((key) => LABEL[key])
                .join(" → ");
        const firstChoiceOrder = (ballot) =>
            ORDER.indexOf(ballot.pattern.path[0]);

        // ---------------------------------------------------------------- unit chart: every ballot, as horizontal bars
        (function dots() {
            const stage = d3.select("#dots"),
                canvas = stage.select("canvas").node(),
                svg = stage.select("svg");
            const ctx = canvas.getContext("2d");
            d3.select("#legend-dots")
                .selectAll("span")
                .data(CANDIDATES)
                .join("span")
                .style("--sw", (key) => `var(--c-${key})`)
                .text((key) => `1st choice ${LABEL[key]}`);

            // Rows: one per candidate still in the race, plus "N" (not counting) for exhausted and overvoted ballots.
            const ROWS = [...CANDIDATES, "N"];
            const rowKey = (status) =>
                status === "X" || status === "O" ? "N" : status;
            const rowsFor = (round) => [
                ...CANDIDATES.filter(
                    (key) => data.rounds[round].votes[key] > 0,
                ),
                "N",
            ];
            const maxVotes = d3.max(data.rounds, (roundData) =>
                d3.max(CANDIDATES, (key) => roundData.votes[key]),
            );
            // The majority line can sit past the longest bar (round 1 needs more votes than anyone ever gets).
            const maxNeeded = d3.max(
                data.rounds,
                (roundData) => Math.floor(roundData.continuing / 2) + 1,
            );
            const maxBarLength = Math.max(maxVotes, maxNeeded);
            const maxExhausted = d3.max(
                    data.rounds,
                    (roundData) => roundData.exhausted,
                ),
                maxOvervotes = d3.max(
                    data.rounds,
                    (roundData) => roundData.overvotes,
                );
            const TOP = 24,
                LABEL_H = 18,
                GAP = 10,
                PAD = 2;
            let width,
                height,
                spacing, // distance between neighboring dots
                dotSize,
                dotsPerColumn,
                rowHeight,
                quadtree,
                movers = null; // mask of ballots changing rows during a forward step

            const majorityGroup = svg.append("g").attr("class", "majority");
            const labelGroup = svg.append("g");
            const majorityLine = majorityGroup
                .append("line")
                .attr("stroke", "var(--text-2)")
                .attr("stroke-dasharray", "4 3");
            const majorityText = majorityGroup
                .append("text")
                .attr("class", "muted halo")
                .attr("y", TOP - 10);

            // Largest dot spacing at which the round with the most rows fits the stage.
            function size() {
                width = stage.node().clientWidth;
                height = stage.node().clientHeight;
                const maxRows = d3.max(
                    d3.range(NUM_ROUNDS),
                    (round) => rowsFor(round).length,
                );
                for (spacing = 4; ; spacing -= 0.25) {
                    const columns = Math.floor((width - 2 * PAD) / spacing);
                    dotsPerColumn = Math.ceil(maxBarLength / columns);
                    while (
                        Math.ceil(maxOvervotes / dotsPerColumn) +
                            2 +
                            Math.ceil(maxExhausted / dotsPerColumn) >
                        columns
                    )
                        dotsPerColumn++;
                    rowHeight = dotsPerColumn * spacing + LABEL_H + GAP;
                    if (TOP + maxRows * rowHeight <= height || spacing <= 1.5)
                        break;
                }
                dotSize = spacing >= 3 ? spacing - 1 : spacing * 0.7;
                const pixelRatio = devicePixelRatio || 1;
                canvas.width = width * pixelRatio;
                canvas.height = height * pixelRatio;
                canvas.style.width = width + "px";
                canvas.style.height = height + "px";
                ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
                svg.attr("width", width).attr("height", height);
            }

            // Top y of each row, without moving any ballots.
            function rowTops(rows) {
                const rowY = {};
                rows.forEach(
                    (row, rowIndex) => (rowY[row] = TOP + rowIndex * rowHeight),
                );
                return rowY;
            }

            // Target positions for every ballot when counted as in `round`, drawn with the given rows.
            // Bars fill column by column, oldest arrivals on the left, so each round's transfers extend the bar to the right.
            function layout(round, rows) {
                const rowY = rowTops(rows);
                const statusOf = (ballot) => ballot.pattern.path[round];
                // The round in which a ballot arrived at its current status.
                const arrivedIn = (ballot) => {
                    let arrival = round;
                    while (
                        arrival > 0 &&
                        ballot.pattern.path[arrival - 1] === statusOf(ballot)
                    )
                        arrival--;
                    return arrival;
                };
                for (const [row, list] of d3.group(ballots, (ballot) =>
                    rowKey(statusOf(ballot)),
                )) {
                    list.sort(
                        (ballotA, ballotB) =>
                            arrivedIn(ballotA) - arrivedIn(ballotB) ||
                            firstChoiceOrder(ballotA) -
                                firstChoiceOrder(ballotB) ||
                            ballotA.pattern.index - ballotB.pattern.index,
                    );
                    const place = (group, startColumn) =>
                        group.forEach((ballot, position) => {
                            ballot.toX =
                                PAD +
                                (startColumn +
                                    Math.floor(position / dotsPerColumn)) *
                                    spacing;
                            ballot.toY =
                                rowY[row] +
                                LABEL_H +
                                (position % dotsPerColumn) * spacing;
                        });
                    if (row === "N") {
                        // overvotes first, then a small gap, then exhausted
                        const overvoted = list.filter(
                                (ballot) => statusOf(ballot) === "O",
                            ),
                            exhausted = list.filter(
                                (ballot) => statusOf(ballot) !== "O",
                            );
                        place(overvoted, 0);
                        place(
                            exhausted,
                            overvoted.length
                                ? Math.ceil(overvoted.length / dotsPerColumn) +
                                      1
                                : 0,
                        );
                    } else place(list, 0);
                }
                return rowY;
            }

            function draw() {
                ctx.clearRect(0, 0, width, height);
                const selection = activeSelection(),
                    emphasized = selection ? selection.mask : movers;
                // Faded pass first (when anything is emphasized), then emphasized ballots on top.
                for (const pass of emphasized ? [0, 1] : [1]) {
                    ctx.globalAlpha = pass ? 1 : selection ? 0.15 : 0.3;
                    for (const key of ORDER) {
                        ctx.fillStyle = color(key);
                        for (const ballot of ballots) {
                            if (
                                ballot.pattern.path[0] !== key ||
                                (emphasized &&
                                    emphasized[ballot.index] !== pass)
                            )
                                continue;
                            ctx.fillRect(ballot.x, ballot.y, dotSize, dotSize);
                        }
                    }
                }
                ctx.globalAlpha = 1;
            }

            // Row labels. Counts tick from their old value to the new one over `duration`.
            const shownCounts = {},
                lastRowY = {};
            function labels(
                round,
                rowY,
                { duration = 0, eliminated = null } = {},
            ) {
                const roundData = data.rounds[round];
                Object.assign(lastRowY, rowY);
                const rowLabels = labelGroup
                    .selectAll("g.rowlabel")
                    .data(ROWS, (row) => row)
                    .join((enter) => {
                        const group = enter
                            .append("g")
                            .attr("class", "rowlabel")
                            .style("opacity", 0);
                        const text = group
                            .append("text")
                            .attr("class", "halo")
                            .attr("y", LABEL_H - 5);
                        text.append("tspan").attr("class", "name strong");
                        text.append("tspan").attr("class", "count");
                        text.append("tspan").attr("class", "note muted");
                        text.append("tspan").attr("class", "hl strong");
                        return group;
                    });
                rowLabels
                    .transition()
                    .duration(duration)
                    .attr(
                        "transform",
                        (row) => `translate(${PAD},${lastRowY[row] ?? TOP})`,
                    )
                    .style("opacity", (row) => (row in rowY ? 1 : 0));
                rowLabels
                    .select(".name")
                    .text((row) => (row === "N" ? "Not counting" : LABEL[row]));
                rowLabels
                    .select(".note")
                    .text((row) =>
                        row === eliminated
                            ? "  eliminated: ballots move to their next choice"
                            : "",
                    );
                rowLabels
                    .select(".count")
                    .transition()
                    .duration(duration)
                    .textTween((row) => {
                        const target =
                            row === "N"
                                ? [roundData.exhausted, roundData.overvotes]
                                : [roundData.votes[row], 0];
                        const interpolate = d3.interpolate(
                            shownCounts[row] || target,
                            target,
                        );
                        shownCounts[row] = target;
                        return (progress) => {
                            const [count, overvotes] = interpolate(
                                progress,
                            ).map(Math.round);
                            return row === "N"
                                ? `  ${formatCount(count)} exhausted · ${formatCount(overvotes)} overvote`
                                : `  ${formatCount(count)} · ${formatPercent(count / roundData.continuing)}`;
                        };
                    });
                highlightLabels();
            }
            function highlightLabels() {
                const selection = activeSelection(),
                    highlighted = {};
                if (selection)
                    for (const ballot of ballots)
                        if (selection.mask[ballot.index]) {
                            const row = rowKey(
                                ballot.pattern.path[state.round],
                            );
                            highlighted[row] = (highlighted[row] || 0) + 1;
                        }
                labelGroup
                    .selectAll("g.rowlabel")
                    .select(".hl")
                    .text((row) =>
                        highlighted[row]
                            ? `  · ${formatCount(highlighted[row])} highlighted`
                            : "",
                    );
            }

            // Majority line: half of the ballots still counting. Every bar has the same dots per column, so it's one x for all rows.
            function majority(round, rowY, rows, duration) {
                const roundData = data.rounds[round],
                    needed = Math.floor(roundData.continuing / 2) + 1;
                const lineX = PAD + Math.ceil(needed / dotsPerColumn) * spacing,
                    lastRow = rows.filter((row) => row !== "N").at(-1);
                majorityLine
                    .transition()
                    .duration(duration)
                    .attr("x1", lineX)
                    .attr("x2", lineX)
                    .attr("y1", TOP - 6)
                    .attr("y2", rowY[lastRow] + rowHeight - GAP);
                majorityText
                    .interrupt()
                    .attr("text-anchor", "middle")
                    .text(
                        `Majority needs ${formatCount(needed)} of ${formatCount(roundData.continuing)} counting ballots`,
                    );
                // Centered on the line, but slid inward so neither end is clipped (+2 for the halo).
                const halfWidth =
                    majorityText.node().getComputedTextLength() / 2 + 2;
                const textX = Math.max(
                    halfWidth,
                    Math.min(width - halfWidth, lineX),
                );
                majorityText.transition().duration(duration).attr("x", textX);
            }

            function buildQuadtree() {
                quadtree = d3.quadtree(
                    ballots,
                    (ballot) => ballot.toX + dotSize / 2,
                    (ballot) => ballot.toY + dotSize / 2,
                );
            }

            // Phases run one after another; starting a new sequence cancels the old one mid-flight.
            let sequenceId = 0,
                timer = null;
            function run(phases) {
                const id = ++sequenceId;
                if (timer) timer.stop();
                const next = (phaseIndex) => {
                    if (id !== sequenceId) return;
                    if (phaseIndex === phases.length) return buildQuadtree();
                    const phase = phases[phaseIndex];
                    ballots.forEach((ballot) => {
                        ballot.fromX = ballot.x;
                        ballot.fromY = ballot.y;
                    });
                    const rowY = phase.layout();
                    ballots.forEach((ballot) => {
                        ballot.delay = phase.delay ? phase.delay(ballot) : 0;
                    });
                    phase.start && phase.start(rowY);
                    const total =
                            phase.duration +
                            d3.max(ballots, (ballot) => ballot.delay),
                        ease = d3.easeCubicInOut;
                    timer = d3.timer((elapsed) => {
                        for (const ballot of ballots) {
                            const eased = ease(
                                Math.max(
                                    0,
                                    Math.min(
                                        1,
                                        (elapsed - ballot.delay) /
                                            phase.duration,
                                    ),
                                ),
                            );
                            ballot.x =
                                ballot.fromX +
                                (ballot.toX - ballot.fromX) * eased;
                            ballot.y =
                                ballot.fromY +
                                (ballot.toY - ballot.fromY) * eased;
                        }
                        draw();
                        if (elapsed >= total) {
                            timer.stop();
                            timer = null;
                            phase.end && phase.end();
                            next(phaseIndex + 1);
                        }
                    });
                };
                next(0);
            }

            function goTo(prev, round) {
                if (round === prev + 1) {
                    // One step forward: flag the eliminated candidate, fly their ballots to each destination in turn, then close the gap.
                    const rowsPrev = rowsFor(prev),
                        rowsNext = rowsFor(round),
                        eliminated = data.rounds[prev].eliminated;
                    movers = new Uint8Array(ballots.length);
                    ballots.forEach((ballot) => {
                        const path = ballot.pattern.path;
                        movers[ballot.index] =
                            path[prev] !== path[round] ? 1 : 0;
                    });
                    const flyDuration = TIMING.fly + 4 * TIMING.stagger;
                    run([
                        {
                            duration: TIMING.flag,
                            layout: () => {
                                ballots.forEach((ballot) => {
                                    ballot.toX = ballot.x;
                                    ballot.toY = ballot.y;
                                });
                                return null;
                            },
                            start: () => {
                                labels(prev, rowTops(rowsPrev), { eliminated });
                            },
                        },
                        {
                            duration: TIMING.fly,
                            layout: () => layout(round, rowsPrev),
                            delay: (ballot) =>
                                movers[ballot.index]
                                    ? rowsPrev.indexOf(
                                          rowKey(ballot.pattern.path[round]),
                                      ) *
                                          TIMING.stagger +
                                      Math.random() * 200
                                    : 0,
                            start: (rowY) => {
                                labels(round, rowY, {
                                    duration: flyDuration,
                                    eliminated,
                                });
                                majority(round, rowY, rowsPrev, flyDuration);
                            },
                        },
                        {
                            duration: TIMING.collapse,
                            layout: () => layout(round, rowsNext),
                            start: (rowY) => {
                                labels(round, rowY, {
                                    duration: TIMING.collapse,
                                });
                                majority(
                                    round,
                                    rowY,
                                    rowsNext,
                                    TIMING.collapse,
                                );
                            },
                            end: () => {
                                movers = null;
                                draw();
                            },
                        },
                    ]);
                } else {
                    movers = null;
                    const rows = rowsFor(round);
                    run([
                        {
                            duration: 1000,
                            layout: () => layout(round, rows),
                            delay: () => Math.random() * 250,
                            start: (rowY) => {
                                labels(round, rowY, { duration: 1000 });
                                majority(round, rowY, rows, 1000);
                            },
                        },
                    ]);
                }
            }

            function jumpTo(round) {
                const rows = rowsFor(round),
                    rowY = layout(round, rows);
                ballots.forEach((ballot) => {
                    ballot.x = ballot.toX;
                    ballot.y = ballot.toY;
                });
                labels(round, rowY);
                majority(round, rowY, rows, 0);
                draw();
                buildQuadtree();
            }

            const ballotAt = (x, y) =>
                quadtree && quadtree.find(x, y, Math.max(4, spacing * 1.5));
            const samePattern = (pattern) =>
                selectWhere(
                    (other) => other.pattern === pattern,
                    rankingLabel(pattern),
                );
            // Click: highlight that dot's ranking, or clear if it missed every dot.
            svg.on("click", (event) => {
                const [mouseX, mouseY] = d3.pointer(event);
                const ballot = ballotAt(mouseX, mouseY);
                pin(ballot ? samePattern(ballot.pattern) : null);
            });

            // Hover: tooltip always; preview that ranking only when nothing is pinned.
            svg.on("mousemove", (event) => {
                const [mouseX, mouseY] = d3.pointer(event);
                const ballot = ballotAt(mouseX, mouseY);
                if (ballot) showTip(event, describeBallot(ballot.pattern));
                else hideTip();
                if (!state.pinned) {
                    const current = state.preview && state.preview.pattern;
                    if (ballot && current !== ballot.pattern) {
                        const selection = samePattern(ballot.pattern);
                        selection.pattern = ballot.pattern;
                        preview(selection);
                    }
                    if (!ballot && state.preview) preview(null);
                }
            }).on("mouseleave", () => {
                hideTip();
                if (state.preview) preview(null);
            });

            size();
            jumpTo(state.round);
            roundListeners.push(goTo);
            selectionListeners.push(() => {
                draw();
                highlightLabels();
            });
            addEventListener("resize", () => {
                ++sequenceId;
                if (timer) timer.stop();
                movers = null;
                size();
                jumpTo(state.round);
            });
            matchMedia("(prefers-color-scheme: dark)").addEventListener(
                "change",
                draw,
            );
        })();

        // ---------------------------------------------------------------- sankey: round-by-round flows, zoomed on the current round
        (function flows() {
            const stage = d3.select("#sankey");
            // Nodes: one per (round, status). Links: ballots moving from one status to the next between rounds.
            const nodes = [],
                links = new Map();
            for (let round = 0; round < NUM_ROUNDS; round++) {
                const counts = d3.rollup(
                    patterns,
                    (group) => d3.sum(group, (pattern) => pattern.n),
                    (pattern) => pattern.path[round],
                );
                ORDER.forEach((key) => {
                    if (counts.get(key))
                        nodes.push({ id: `${round}:${key}`, round, key });
                });
            }
            const linkId = (round, from, to) =>
                `${round}:${from}>${round + 1}:${to}`;
            for (let round = 0; round < NUM_ROUNDS - 1; round++)
                for (const pattern of patterns) {
                    const from = pattern.path[round],
                        to = pattern.path[round + 1];
                    const id = linkId(round, from, to);
                    if (!links.has(id))
                        links.set(id, {
                            id,
                            round,
                            source: `${round}:${from}`,
                            target: `${round + 1}:${to}`,
                            value: 0,
                        });
                    links.get(id).value += pattern.n;
                }
            const linkLabel = (link) =>
                `${LABEL[link.source.key]} (round ${link.round + 1}) → ${LABEL[link.target.key]} (round ${link.round + 2})`;
            const linkSelection = (link) =>
                selectWhere(
                    (ballot) =>
                        ballot.pattern.path[link.round] === link.source.key &&
                        ballot.pattern.path[link.round + 1] === link.target.key,
                    linkLabel(link),
                );
            const nodeSelection = (node) =>
                selectWhere(
                    (ballot) => ballot.pattern.path[node.round] === node.key,
                    `counting for ${LABEL[node.key]} in round ${node.round + 1}`,
                );

            // How many highlighted ballots sit in each node and link.
            let highlightCounts = null;
            function countHighlighted() {
                const selection = activeSelection(),
                    counts = new Map();
                if (!selection) return null;
                const add = (id) => counts.set(id, (counts.get(id) || 0) + 1);
                for (const ballot of ballots) {
                    if (!selection.mask[ballot.index]) continue;
                    const path = ballot.pattern.path;
                    for (let round = 0; round < NUM_ROUNDS; round++) {
                        add(`${round}:${path[round]}`);
                        if (round < NUM_ROUNDS - 1)
                            add(linkId(round, path[round], path[round + 1]));
                    }
                }
                return counts;
            }
            const highlightCount = (id) =>
                (highlightCounts && highlightCounts.get(id)) || 0;

            // Every link keeps its ballots in one fixed order: first choice, then exact ranking (the unit chart's order
            // within a pile). A highlighted set then occupies specific stretches of the link, not just "the top N".
            const linkBallots = new Map();
            for (let round = 0; round < NUM_ROUNDS - 1; round++)
                for (const ballot of ballots) {
                    const path = ballot.pattern.path;
                    const id = linkId(round, path[round], path[round + 1]);
                    if (!linkBallots.has(id)) linkBallots.set(id, []);
                    linkBallots.get(id).push(ballot);
                }
            for (const list of linkBallots.values())
                list.sort(
                    (ballotA, ballotB) =>
                        firstChoiceOrder(ballotA) - firstChoiceOrder(ballotB) ||
                        ballotA.pattern.index - ballotB.pattern.index,
                );

            // Contiguous runs of highlighted ballots in each link: id -> [[start, length], ...].
            let highlightRuns = null;
            function findRuns() {
                const selection = activeSelection();
                if (!selection) return null;
                const runsByLink = new Map();
                for (const [id, list] of linkBallots) {
                    const runs = [];
                    let start = -1;
                    list.forEach((ballot, position) => {
                        if (selection.mask[ballot.index]) {
                            if (start < 0) start = position;
                        } else if (start >= 0) {
                            runs.push([start, position - start]);
                            start = -1;
                        }
                    });
                    if (start >= 0) runs.push([start, list.length - start]);
                    if (runs.length) runsByLink.set(id, runs);
                }
                return runsByLink;
            }

            // Zoom: the gap leading into the current round gets most of the width; the next one is a narrow preview.
            const gapWeight = (gap, round) =>
                gap === round - 1 ? 5 : gap === round ? 1.6 : 1;

            let chart = { round() {}, highlight() {} };
            function render() {
                stage.selectAll("*").remove();
                const width = stage.node().clientWidth,
                    height = stage.node().clientHeight,
                    NODE_WIDTH = 12;
                const margin = { top: 26, right: 104, bottom: 4, left: 74 };
                const svg = stage
                    .append("svg")
                    .attr("width", width)
                    .attr("height", height)
                    .on("click", (event) => {
                        if (event.target === event.currentTarget) pin(null);
                    });
                const { nodes: sankeyNodes, links: sankeyLinks } = d3
                    .sankey()
                    .nodeId((node) => node.id)
                    .nodeWidth(NODE_WIDTH)
                    .nodePadding(14)
                    .nodeSort(null)
                    .extent([
                        [margin.left, margin.top],
                        [width - margin.right, height - margin.bottom],
                    ])({
                    nodes: nodes.map((node) => ({ ...node })),
                    links: [...links.values()].map((link) => ({ ...link })),
                });

                // x position of each round's column when zoomed on `round`.
                const columnPositions = (round) => {
                    const weights = d3
                            .range(NUM_ROUNDS - 1)
                            .map((gap) => gapWeight(gap, round)),
                        span = width - margin.left - margin.right - NODE_WIDTH,
                        totalWeight = d3.sum(weights);
                    const positions = [margin.left];
                    weights.forEach((weight, gap) =>
                        positions.push(
                            positions[gap] + (span * weight) / totalWeight,
                        ),
                    );
                    return positions;
                };

                const band = svg
                    .append("rect")
                    .attr("y", 18)
                    .attr("height", height - 18)
                    .attr("width", NODE_WIDTH + 16)
                    .attr("rx", 6)
                    .attr("fill", "var(--background-2)");
                const headings = svg
                    .append("g")
                    .selectAll("text")
                    .data(d3.range(NUM_ROUNDS))
                    .join("text")
                    .attr("class", "head")
                    .attr("y", 13)
                    .attr("text-anchor", "middle")
                    .text((round) => `Round ${round + 1}`)
                    .on("click", (event, round) => {
                        stopPlay();
                        setRound(round);
                    });

                const linkPaths = svg
                    .append("g")
                    .attr("fill", "none")
                    .selectAll("path")
                    .data(sankeyLinks)
                    .join("path")
                    .attr("class", "link")
                    .attr("stroke", (link) => color(link.source.key))
                    .attr("stroke-width", (link) => Math.max(1, link.width))
                    .on("mouseenter", (event, link) =>
                        preview(linkSelection(link)),
                    )
                    .on("mousemove", (event, link) =>
                        showTip(
                            event,
                            `<b>${formatCount(link.value)}</b> ballots<br>${linkLabel(link)}` +
                                (link.source.key === link.target.key
                                    ? "<br><span style='opacity:.75'>stayed with the same candidate</span>"
                                    : ""),
                        ),
                    )
                    .on("mouseleave", () => {
                        hideTip();
                        preview(null);
                    })
                    .on("click", (event, link) => pin(linkSelection(link)));
                const strandGroup = svg
                    .append("g")
                    .attr("fill", "none")
                    .style("pointer-events", "none");
                const nodeRects = svg
                    .append("g")
                    .selectAll("rect")
                    .data(sankeyNodes)
                    .join("rect")
                    .attr("class", "node")
                    .attr("y", (node) => node.y0)
                    .attr("width", NODE_WIDTH)
                    .attr("height", (node) => Math.max(1, node.y1 - node.y0))
                    .attr("rx", 2)
                    .attr("fill", (node) => color(node.key))
                    .on("mouseenter", (event, node) =>
                        preview(nodeSelection(node)),
                    )
                    .on("mousemove", (event, node) =>
                        showTip(
                            event,
                            `<b>${LABEL[node.key]}</b>, round ${node.round + 1}<br>${formatCount(node.value)} ballots`,
                        ),
                    )
                    .on("mouseleave", () => {
                        hideTip();
                        preview(null);
                    })
                    .on("click", (event, node) => pin(nodeSelection(node)));
                const nodeHighlightGroup = svg
                    .append("g")
                    .style("pointer-events", "none");
                const nodeLabels = svg
                    .append("g")
                    .style("pointer-events", "none")
                    .selectAll("text")
                    .data(sankeyNodes.filter((node) => node.value > 60))
                    .join("text")
                    .attr("class", "halo")
                    .attr("y", (node) => (node.y0 + node.y1) / 2)
                    .attr("dy", "0.35em");

                // Highlighted ballots drawn as thinner strands over their links, plus matching slices of the nodes.
                const linkPath = d3.linkHorizontal();
                function drawHighlights() {
                    const round = state.round,
                        strands = [],
                        slices = [];
                    if (highlightRuns)
                        for (const link of sankeyLinks) {
                            const runs = highlightRuns.get(link.id);
                            if (!runs) continue;
                            const pxPerBallot = link.width / link.value,
                                sourceTop = link.y0 - link.width / 2,
                                targetTop = link.y1 - link.width / 2;
                            for (const [start, length] of runs) {
                                const offset = start * pxPerBallot,
                                    thickness = length * pxPerBallot;
                                strands.push({
                                    id: `${link.id}#${start}`,
                                    link,
                                    thickness,
                                    sourceY: sourceTop + offset + thickness / 2,
                                    targetY: targetTop + offset + thickness / 2,
                                });
                                // Node halves: outgoing slice on the source's right edge, incoming slice on the target's left edge.
                                const sourceWidth = link.source.targetLinks
                                        .length
                                        ? NODE_WIDTH / 2
                                        : NODE_WIDTH,
                                    targetWidth = link.target.sourceLinks.length
                                        ? NODE_WIDTH / 2
                                        : NODE_WIDTH;
                                slices.push({
                                    id: `o${link.id}#${start}`,
                                    node: link.source,
                                    x:
                                        link.source.x0 +
                                        NODE_WIDTH -
                                        sourceWidth,
                                    y: sourceTop + offset,
                                    width: sourceWidth,
                                    height: thickness,
                                });
                                slices.push({
                                    id: `i${link.id}#${start}`,
                                    node: link.target,
                                    x: link.target.x0,
                                    y: targetTop + offset,
                                    width: targetWidth,
                                    height: thickness,
                                });
                            }
                        }
                    strandGroup
                        .selectAll("path")
                        .data(strands, (strand) => strand.id)
                        .join("path")
                        .attr("stroke", (strand) =>
                            color(strand.link.source.key),
                        )
                        .attr("stroke-opacity", (strand) =>
                            strand.link.round < round ? 0.85 : 0.45,
                        )
                        .attr("stroke-width", (strand) =>
                            Math.max(1, strand.thickness),
                        )
                        .attr("d", (strand) =>
                            linkPath({
                                source: [strand.link.source.x1, strand.sourceY],
                                target: [strand.link.target.x0, strand.targetY],
                            }),
                        );
                    nodeHighlightGroup
                        .selectAll("rect")
                        .data(slices, (slice) => slice.id)
                        .join("rect")
                        .attr("x", (slice) => slice.x)
                        .attr("y", (slice) => slice.y)
                        .attr("width", (slice) => slice.width)
                        .attr("height", (slice) => Math.max(1, slice.height))
                        .attr("fill", (slice) => color(slice.node.key))
                        .attr("fill-opacity", (slice) =>
                            slice.node.round <= round ? 1 : 0.5,
                        );
                }

                // Move columns to the given x positions and redraw everything that depends on them.
                function place(positions) {
                    sankeyNodes.forEach((node) => {
                        node.x0 = positions[node.round];
                        node.x1 = positions[node.round] + NODE_WIDTH;
                    });
                    nodeRects.attr("x", (node) => node.x0);
                    linkPaths.attr("d", d3.sankeyLinkHorizontal());
                    headings.attr(
                        "x",
                        (round) => positions[round] + NODE_WIDTH / 2,
                    );
                    band.attr("x", positions[state.round] - 8);
                    nodeLabels
                        .attr("x", (node) =>
                            node.round === state.round
                                ? node.x1 + 6
                                : node.x0 - 6,
                        )
                        .attr("text-anchor", (node) =>
                            node.round === state.round ? "start" : "end",
                        );
                    drawHighlights();
                }

                // Opacity by time: flows into the current round are strongest, older ones quieter, future ones ghosted.
                const dimmed = () => (highlightCounts ? 0.35 : 1);
                const linkOpacity = (link) =>
                    (link.round === state.round - 1
                        ? 0.5
                        : link.round < state.round - 1
                          ? 0.28
                          : 0.06) * dimmed();
                const nodeOpacity = (node) =>
                    (node.round > state.round ? 0.15 : 1) * dimmed();
                function styleAll(duration = 0) {
                    linkPaths
                        .interrupt()
                        .attr("stroke-dasharray", null)
                        .transition()
                        .duration(duration)
                        .attr("stroke-opacity", linkOpacity);
                    nodeRects
                        .transition()
                        .duration(duration)
                        .attr("fill-opacity", nodeOpacity);
                    nodeLabels
                        .text(
                            (node) =>
                                `${LABEL[node.key]} ${formatCount(node.value)}` +
                                (highlightCount(node.id)
                                    ? ` (${formatCount(highlightCount(node.id))})`
                                    : ""),
                        )
                        .style("display", (node) =>
                            node.round === state.round ||
                            (node.round === 0 && state.round > 0)
                                ? null
                                : "none",
                        );
                    headings.classed("muted", (round) => round !== state.round);
                }

                let positions = columnPositions(state.round);
                place(positions);
                styleAll();

                chart.highlight = () => {
                    styleAll();
                    drawHighlights();
                };
                chart.round = (prev, round) => {
                    const step = round === prev + 1,
                        target = columnPositions(round),
                        from = positions;
                    headings.classed("muted", (heading) => heading !== round);
                    nodeLabels.style("display", "none");
                    // Zoom the columns, then (on a forward step) draw the new round's flows in, in the same order the dots fly.
                    svg.transition("zoom")
                        .duration(step ? TIMING.flag : 900)
                        .ease(d3.easeCubicInOut)
                        .tween("zoom", () => {
                            const interpolate = d3.interpolate(from, target);
                            return (progress) =>
                                place((positions = interpolate(progress)));
                        })
                        .on("end", () => {
                            styleAll(step ? 0 : 300);
                            if (!step) return;
                            linkPaths
                                .filter((link) => link.round === prev)
                                .interrupt()
                                .attr("stroke-opacity", linkOpacity)
                                .each(function () {
                                    const length = this.getTotalLength();
                                    d3.select(this)
                                        .attr(
                                            "stroke-dasharray",
                                            `${length} ${length}`,
                                        )
                                        .attr("stroke-dashoffset", length);
                                })
                                .transition()
                                .delay(
                                    (link) =>
                                        ORDER.indexOf(link.target.key) *
                                        TIMING.stagger,
                                )
                                .duration(TIMING.fly)
                                .ease(d3.easeCubicInOut)
                                .attr("stroke-dashoffset", 0)
                                .on("end", function () {
                                    d3.select(this).attr(
                                        "stroke-dasharray",
                                        null,
                                    );
                                });
                            nodeRects
                                .filter((node) => node.round === round)
                                .attr("fill-opacity", 0.15)
                                .transition()
                                .delay(TIMING.fly)
                                .duration(4 * TIMING.stagger)
                                .attr("fill-opacity", nodeOpacity);
                        });
                };
            }
            render();
            roundListeners.push((prev, round) => chart.round(prev, round));
            selectionListeners.push(() => {
                highlightCounts = countHighlighted();
                highlightRuns = findRuns();
                chart.highlight();
            });
            addEventListener("resize", render);
        })();

        // ---------------------------------------------------------------- data notes
        const ballotsTotal = d3.sum(data.patterns, (pattern) => pattern.n);
        const blank = d3.sum(
            data.patterns.filter((pattern) => pattern.path[0] === "-"),
            (pattern) => pattern.n,
        );
        const officialFinal = official.rounds.at(-1),
            ourFinal = data.rounds.at(-1);
        d3.select("#notes").html(
            `Cleaned and transformed by <code>data/prep.py</code> from the official cast vote record (CVR) file available on
			<a href="https://www.elections.alaska.gov/election-results/e/">Alaska's state elections site.</a>
			
			${formatCount(ballotsTotal)} ballots include this race, ` +
			`and ${formatCount(blank)} were blank (not shown). We also used Alaska's official rules: an overvote ends a ballot, ` +
			`two skipped ranks in a row exhaust it, and unresolved write-ins are ignored. It produces the same winner and elimination order as the ` +
			`official results. Final round: Berry ${formatCount(ourFinal.votes.B)} (official ${formatCount(officialFinal.votes.B)}), ` +
			`Tilton ${formatCount(ourFinal.votes.T)} (official ${formatCount(officialFinal.votes.T)}). ` +
			`There was a discrepancy between the printed official report and these ballot records. The ballot file has ${formatCount(blank - official.rounds[0].blanks)} more blank ballots than the official report.`,
        );

        updateRoundUI(0);
    },
);
