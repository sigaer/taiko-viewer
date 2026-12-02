"""Render the Viewer's ranked plays using the center's taikob20 V2 layout."""
import json
import os
import sys


def render(data):
    from taiko_bot.runtime.player.center.b30_support.b30_render import render_b30_image
    from taiko_bot.runtime.player.center.b30_support.taikob_v2 import (
        V2_DIM_COLUMNS, V2_TREND_COLORS, V2_TREND_SHORT_LABELS,
    )

    entries = data["entries"]
    scores = {(e["song_no"], e["level"]): e["rating"] for e in entries}

    def rating(entry):
        return scores[(entry["song_no"], entry["level"])]

    def dimensions(summary):
        return dict(zip(V2_DIM_COLUMNS, summary["dimensions"], strict=True))

    experimental = data["experimental"]
    original = data["original"]
    return render_b30_image(
        0, N=20, min_level=3, rating_label="实验 V2 B20",
        userdata={"profile": {"gameCostume": data["costume"]}, "songs": entries},
        results_from_userdata_fn=lambda _: entries,
        aggregate_topn_value_fn=lambda *_: experimental["rating"],
        compute_dim_topn_means_fn=lambda *_: dimensions(experimental),
        entry_rating_getter=rating, card_rating_resolver=rating,
        trend_dim_columns=V2_DIM_COLUMNS, trend_short_labels=V2_TREND_SHORT_LABELS,
        trend_colors=V2_TREND_COLORS, observed_at=data["capturedAt"],
        comparison={"previous": {"rating": original["rating"], "dimensions": dimensions(original),
                                 "top": data["originalTop"]}},
    )


if __name__ == "__main__":
    # Imported renderer modules can also log at import time or through native stdout.
    with os.fdopen(os.dup(sys.stdout.fileno()), "wb") as output:
        os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
        output.write(render(json.load(sys.stdin)))
