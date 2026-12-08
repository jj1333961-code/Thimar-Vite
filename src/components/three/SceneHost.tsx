import { useEffect, useMemo, useState } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { AmbientScene, HeroScene, TrophyScene } from "./scenes";
import { qualityFor, type QualityTier } from "../../lib/three/capability";

type SceneKind = "hero" | "ambient" | "trophy";

/**
 * مضخة إطارات محدودة المعدل: الخلفية الزخرفية لا تحتاج 60 إطارًا،
 * وتخفيضها يوفّر المعالج والبطارية على أجهزة أندرويد المتوسطة.
 */
function FramePump({ fps }: { fps: number }) {
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    if (fps <= 0) return;
    const timer = window.setInterval(() => invalidate(), Math.round(1000 / fps));
    return () => window.clearInterval(timer);
  }, [fps, invalidate]);
  return null;
}

/**
 * مضيف WebGL: يُحمَّل كسولًا في حزمة منفصلة حتى لا يدفع ثمن three.js
 * من لا يصل إلى مشهد ثلاثي الأبعاد.
 */
export default function SceneHost({
  kind,
  outcome,
  tier,
  reduced,
}: {
  kind: SceneKind;
  outcome?: "win" | "lose" | "draw";
  tier: QualityTier;
  reduced: boolean;
}) {
  const [visible, setVisible] = useState(
    () => typeof document === "undefined" || document.visibilityState !== "hidden",
  );

  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);

  const quality = useMemo(() => qualityFor(tier), [tier]);
  /* الخلفية المحيطة زخرفية: 20 إطارًا/ث، وإطار واحد ساكن على الأجهزة الضعيفة. */
  const passive = kind === "ambient" || (kind === "hero" && tier === "low");
  const pumpFps = kind === "ambient" ? (tier === "low" ? 0 : 20) : 30;
  const camera = useMemo(() => {
    if (kind === "ambient") {
      return { position: [0, 0.4, 6.2] as [number, number, number], fov: 46 };
    }
    if (kind === "trophy") {
      return { position: [0, 0.18, 3.2] as [number, number, number], fov: 34 };
    }
    return { position: [0, 0.72, 4.95] as [number, number, number], fov: 40 };
  }, [kind]);

  return (
    <Canvas
      dpr={quality.dpr}
      frameloop={!visible || reduced || passive ? "demand" : "always"}
      camera={camera}
      gl={{
        alpha: true,
        antialias: quality.antialias,
        powerPreference: "high-performance",
        preserveDrawingBuffer: false,
        stencil: false,
        depth: true,
      }}
      style={{ background: "transparent", touchAction: "pan-y" }}
      onCreated={({ gl, camera: cam }) => {
        gl.setClearColor(new THREE.Color("#080808"), 0);
        gl.toneMapping = THREE.ACESFilmicToneMapping;
        gl.toneMappingExposure = 1.08;
        if (kind === "trophy") cam.lookAt(0, -0.08, 0);
        else if (kind === "ambient") cam.lookAt(0, 0.5, 0);
        else cam.lookAt(0, 0.7, 0);
      }}
    >
      {passive && !reduced ? <FramePump fps={pumpFps} /> : null}
      {kind === "ambient" ? <AmbientScene tier={tier} reduced={reduced} /> : null}
      {kind === "hero" ? <HeroScene tier={tier} reduced={reduced} /> : null}
      {kind === "trophy" ? (
        <TrophyScene outcome={outcome ?? "win"} tier={tier} reduced={reduced} />
      ) : null}
    </Canvas>
  );
}
