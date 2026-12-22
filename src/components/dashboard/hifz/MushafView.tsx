import { useEffect, useState } from "react";
import MushafPagesText from "../MushafPagesText";
import { surahNameOf } from "../../../lib/hifz/quranMeta";
import type { HifzCtl } from "./types";

/** عرض المصحف داخل نظام الحفظ مع تمييز الآية المطلوبة بلون ذهبي والانتقال المباشر للتسميع. */
export default function MushafView({ ctl }: { ctl: HifzCtl }) {
  const mushaf = ctl.mushaf;
  const [askTasmee, setAskTasmee] = useState(false);

  useEffect(() => {
    if (!mushaf) setAskTasmee(false);
  }, [mushaf]);

  if (!mushaf) return null;

  const handleClose = () => {
    ctl.update((prev) => ({
      ...prev,
      settings: { ...prev.settings, lastRead: { surah: mushaf.surah, ayah: mushaf.ayah, page: mushaf.page, at: Date.now() } },
    }));
    ctl.closeMushaf();
  };

  return (
    <div className="hifz-mushaf-layer">
      <MushafPagesText onClose={handleClose} initialPage={mushaf.page} initialHighlight={mushaf.highlight} />
      <div className="hifz-mushaf-bar">
        <span className="hifz-mushaf-ref">
          {surahNameOf(mushaf.surah)} · الآية {mushaf.ayah} · صفحة {mushaf.page}
        </span>
        <button type="button" className="hifz-btn hifz-btn-gold" onClick={() => setAskTasmee(true)}>
          🎙️ تسميع هذه الآية
        </button>
      </div>
      {askTasmee ? (
        <div className="hifz-modal-backdrop" onClick={() => setAskTasmee(false)}>
          <div className="hifz-modal" onClick={(event) => event.stopPropagation()}>
            <h3>الانتقال إلى التسميع</h3>
            <p>
              هل تريد تسميع <strong>{surahNameOf(mushaf.surah)} — الآية {mushaf.ayah}</strong> الآن باستخدام التسميع الذكي؟
            </p>
            <div className="hifz-row">
              <button
                type="button"
                className="hifz-btn hifz-btn-primary"
                onClick={() => {
                  const surah = mushaf.surah;
                  const ayah = mushaf.ayah;
                  ctl.update((prev) => ({
                    ...prev,
                    settings: { ...prev.settings, lastRead: { surah, ayah, page: mushaf.page, at: Date.now() } },
                  }));
                  ctl.closeMushaf();
                  ctl.runTasmee({
                    units: [{ surah, from: ayah, to: ayah }],
                    mode: "mushaf",
                    kind: "mushaf",
                    title: `${surahNameOf(surah)} ${ayah}`,
                  });
                }}
              >
                نعم، ابدأ التسميع
              </button>
              <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => setAskTasmee(false)}>
                لاحقًا
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
