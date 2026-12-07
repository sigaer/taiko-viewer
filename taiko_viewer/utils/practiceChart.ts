// The pinned WebGL parser rejects repeated kusudama heads (9…9…8).
// A head inside an open kusudama is an empty slot, not another balloon.
// Remove this adapter when the pinned player adopts the current TJA parser.
export function preparePracticeChart(chartText: string): string {
  let inChart = false;
  let longNote = "";
  return chartText.split(/(\r?\n)/).map(raw => {
    const comment = raw.indexOf("//");
    const body = comment < 0 ? raw : raw.slice(0, comment);
    const line = body.trim();
    if (/^#START(?:\s|$)/i.test(line)) { inChart = true; longNote = ""; }
    else if (/^#END(?:\s|$)/i.test(line)) { inChart = false; longNote = ""; }
    else if (/^#(?:N|E|M)(?:\s|$)/i.test(line)) longNote = "";
    if (!inChart || !/^[0-9a-z,\s]+$/i.test(line)) return raw;
    const notes = body.replace(/[0-9a-z]/gi, note => {
      if (note === "9" && longNote === "9") return "0";
      if (note === "8") longNote = "";
      else if ("5679".includes(note)) longNote = note;
      return note;
    });
    return notes + (comment < 0 ? "" : raw.slice(comment));
  }).join("");
}
