"""The product name is written with a small "s": PROfixs (owner's request, 2 Jan 2027).
The typefaces do it themselves: in each file the "s" that ends the word P-R-O-f-i-x-s is drawn small. The text stays plain
"PROfixs", so search, copy, translations and screen readers are not affected, and nothing else in the typeface changes.
Needs: pip install fonttools brotli uharfbuzz.  Run: python3 scripts/brand-font.py <out dir> <scale> <file.woff2>..."""
import io, os, sys
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables import otTables as ot
from fontTools.otlLib import builder as B
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.transformPen import TransformPen
import uharfbuzz as hb
WORD = 'PROfixs'

def shape(t, text):
    b = io.BytesIO(); keep = t.flavor; t.flavor = None; t.save(b); t.flavor = keep
    f = hb.Font(hb.Face(b.getvalue())); buf = hb.Buffer(); buf.add_str(text); buf.guess_segment_properties(); hb.shape(f, buf)
    return [t.getGlyphName(i.codepoint) for i in buf.glyph_infos]

def patch(src, out, k):
    t = TTFont(src); cmap = t.getBestCmap(); order = t.getGlyphOrder()
    s = cmap[ord('s')]; raw = [cmap[ord(c)] for c in WORD]; new = 's.brand'
    seqs = [raw] + ([q] if (q := shape(t, WORD)) != raw else [])
    # a light letter at half size would be a hairline: regular and medium files borrow the bold file's "s"
    bold = src.replace('-400-', '-700-').replace('-500-', '-700-'); bt = TTFont(bold) if bold != src and os.path.exists(bold) else t
    bs = bt.getBestCmap()[ord('s')]; kk = k * t['head'].unitsPerEm / bt['head'].unitsPerEm
    pen = TTGlyphPen(None); bt.getGlyphSet()[bs].draw(TransformPen(pen, (kk, 0, 0, kk, 0, 0)))
    adv, lsb = (round(v * kk / k) for v in bt['hmtx'][bs])
    t.setGlyphOrder(order + [new]); t['glyf'].glyphs[new] = g = pen.glyph(); g.recalcBounds(t['glyf'])
    t['hmtx'].metrics[new] = (round(adv * k), round(lsb * k)); t['maxp'].numGlyphs += 1
    if 'GDEF' in t and t['GDEF'].table.GlyphClassDef: t['GDEF'].table.GlyphClassDef.classDefs[new] = 1
    gs = t['GSUB'].table; n = len(gs.LookupList.Lookup); gm = t.getReverseGlyphMap(rebuild=True)
    single = B.buildLookup([B.buildSingleSubstSubtable({s: new})])
    subs = []
    for q in seqs:
        st = ot.ChainContextSubst(); st.Format = 3
        cov = lambda g: B.buildCoverage([g], gm)
        st.BacktrackCoverage = [cov(g) for g in reversed(q[:-1])]; st.InputCoverage = [cov(s)]; st.LookAheadCoverage = []
        st.BacktrackGlyphCount, st.InputGlyphCount, st.LookAheadGlyphCount = len(q) - 1, 1, 0
        r = ot.SubstLookupRecord(); r.SequenceIndex = 0; r.LookupListIndex = n
        st.SubstLookupRecord = [r]; st.SubstCount = 1; subs.append(st)
    chain = B.buildLookup(subs)
    gs.LookupList.Lookup += [single, chain]; gs.LookupList.LookupCount = n + 2
    # "ccmp" is always on: letter spacing and font settings do not switch it off
    recs = gs.FeatureList.FeatureRecord; new_i = None
    for sr in gs.ScriptList.ScriptRecord:
        for ls in [sr.Script.DefaultLangSys] + [l.LangSys for l in sr.Script.LangSysRecord]:
            if not ls: continue
            have = next((i for i in ls.FeatureIndex if recs[i].FeatureTag == 'ccmp'), None)
            if have is None:
                if new_i is None:
                    fr = ot.FeatureRecord(); fr.FeatureTag = 'ccmp'; fr.Feature = ot.Feature(); fr.Feature.FeatureParams = None
                    fr.Feature.LookupListIndex = []; recs.append(fr); new_i = len(recs) - 1
                ls.FeatureIndex.append(have := new_i)
            f = recs[have].Feature
            if n + 1 not in f.LookupListIndex: f.LookupListIndex.append(n + 1); f.LookupCount = len(f.LookupListIndex)
    # the format wants the features in alphabetical order
    by = sorted(range(len(recs)), key=lambda i: (recs[i].FeatureTag, i)); to = {o: i for i, o in enumerate(by)}
    gs.FeatureList.FeatureRecord = [recs[i] for i in by]; gs.FeatureList.FeatureCount = len(recs)
    for sr in gs.ScriptList.ScriptRecord:
        for ls in [sr.Script.DefaultLangSys] + [l.LangSys for l in sr.Script.LangSysRecord]:
            if not ls: continue
            ls.FeatureIndex = sorted(to[i] for i in ls.FeatureIndex); ls.FeatureCount = len(ls.FeatureIndex)
            if ls.ReqFeatureIndex != 0xFFFF: ls.ReqFeatureIndex = to[ls.ReqFeatureIndex]
    # the licence keeps the original names for unmodified files
    for r in t['name'].names:
        if r.nameID in (1, 3, 4, 6, 16): r.string = ('ERPText-' + os.path.basename(src).split('-latin')[0]) if r.nameID == 6 else 'ERP Text'
    got, other = shape(t, WORD + ' x'), shape(t, 'PROfix fixs boss')
    assert got.count(new) == 1 and new not in other, (src, got, other)
    t.flavor = 'woff2'; t.save(os.path.join(out, os.path.basename(src)))

if __name__ == '__main__':
    out, k = sys.argv[1], float(sys.argv[2]); os.makedirs(out, exist_ok=True)
    for f in sys.argv[3:]: patch(f, out, k)
    print(len(sys.argv) - 3, 'typefaces')
