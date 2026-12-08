/**
 * مشاهد ثمار ثلاثية الأبعاد — هندسة حقيقية داخل WebGL.
 *
 * لا صور ولا مجسمات خارجية: كل شيء يُبنى بـthree.js (قباب، محاريب، نجوم
 * إسلامية، كأس، غبار ذهبي) ثم يُضاء بإضاءة معدنية وظلال ناعمة.
 */
import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { qualityFor, type QualityTier } from "../../lib/three/capability";

const GOLD = "#D4AF37";
const GOLD_LIGHT = "#F4D77A";
const GOLD_DARK = "#8A6820";

/* ------------------------------------------------------------------ */
/* أدوات مساعدة                                                        */
/* ------------------------------------------------------------------ */

function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

type Vec3 = [number, number, number];

/** بيئة استوديو مولّدة برمجيًا: ضرورية ليبدو الذهب معدنًا حقيقيًا. */
function StudioEnvironment({ intensity = 0.85 }: { intensity?: number }) {
  const { gl, scene } = useThree();
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    let target: THREE.WebGLRenderTarget | null = null;
    try {
      target = pmrem.fromScene(room, 0.04);
      scene.environment = target.texture;
      scene.environmentIntensity = intensity;
    } catch {
      /* بيئة غير متاحة: تعمل الإضاءة المباشرة وحدها */
    }
    pmrem.dispose();
    (room as THREE.Scene & { dispose?: () => void }).dispose?.();
    return () => {
      scene.environment = null;
      target?.dispose();
    };
  }, [gl, scene, intensity]);
  return null;
}

/** مجموعة تميل بلطف مع مؤشر الفأرة (تُعطَّل مع تقليل الحركة). */
function ParallaxGroup({
  children,
  amount = 0.18,
  enabled = true,
}: {
  children: React.ReactNode;
  amount?: number;
  enabled?: boolean;
}) {
  const ref = useRef<THREE.Group>(null);
  const target = useRef({ x: 0, y: 0 });
  useEffect(() => {
    if (!enabled) return;
    const onMove = (event: PointerEvent) => {
      target.current.x = (event.clientX / window.innerWidth) * 2 - 1;
      target.current.y = (event.clientY / window.innerHeight) * 2 - 1;
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, [enabled]);

  useFrame((state, delta) => {
    const group = ref.current;
    if (!group || !enabled) return;
    const limit = Math.min(delta, 0.05);
    group.rotation.y += (target.current.x * amount - group.rotation.y) * limit * 3;
    group.rotation.x += (target.current.y * amount * 0.5 - group.rotation.x) * limit * 3;
    group.position.y = Math.sin(state.clock.elapsedTime * 0.5) * 0.02;
  });
  return <group ref={ref}>{children}</group>;
}

/* ------------------------------------------------------------------ */
/* قطع معمارية                                                         */
/* ------------------------------------------------------------------ */

/** قبة إسلامية (LatheGeometry) مع هلال وفانوس علوي. */
function Dome({
  position = [0, 0, 0] as Vec3,
  scale = 1,
  color = GOLD,
  roughness = 0.22,
}: {
  position?: Vec3;
  scale?: number;
  color?: string;
  roughness?: number;
}) {
  const profile = useMemo(() => {
    const points: THREE.Vector2[] = [];
    const steps = 22;
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const radius = Math.cos((t * Math.PI) / 2) * 0.98;
      const y = Math.sin((t * Math.PI) / 2) * 0.92 + Math.sin(t * Math.PI) * 0.1;
      points.push(new THREE.Vector2(Math.max(radius, 0.004), y));
    }
    return points;
  }, []);

  return (
    <group position={position} scale={scale}>
      <mesh castShadow={false} receiveShadow={false}>
        <latheGeometry args={[profile, 64]} />
        <meshStandardMaterial
          color={color}
          metalness={0.92}
          roughness={roughness}
          side={THREE.DoubleSide}
          envMapIntensity={1.35}
        />
      </mesh>
      {/* طوق القبة */}
      <mesh position={[0, 0.005, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[1.0, 0.035, 12, 72]} />
        <meshStandardMaterial color={GOLD_LIGHT} metalness={0.95} roughness={0.18} />
      </mesh>
      {/* فانوس/قمة */}
      <mesh position={[0, 1.06, 0]}>
        <sphereGeometry args={[0.1, 20, 16]} />
        <meshStandardMaterial color={GOLD_LIGHT} metalness={1} roughness={0.14} />
      </mesh>
      <mesh position={[0, 1.22, 0]}>
        <coneGeometry args={[0.045, 0.24, 14]} />
        <meshStandardMaterial color={GOLD} metalness={1} roughness={0.2} />
      </mesh>
      <mesh position={[0, 1.38, 0]} rotation={[Math.PI, 0, 0]}>
        <torusGeometry args={[0.07, 0.018, 8, 24, Math.PI * 1.2]} />
        <meshStandardMaterial color={GOLD_LIGHT} metalness={1} roughness={0.15} />
      </mesh>
    </group>
  );
}

/** شكل محراب مدبّب (قوس إسلامي) كمجسم بثق حقيقي. */
function archGeometry(halfWidth: number, height: number, depth: number) {
  const shape = new THREE.Shape();
  shape.moveTo(-halfWidth, 0);
  shape.lineTo(-halfWidth, height * 0.56);
  shape.bezierCurveTo(
    -halfWidth,
    height * 0.84,
    -halfWidth * 0.34,
    height * 0.98,
    0,
    height,
  );
  shape.bezierCurveTo(
    halfWidth * 0.34,
    height * 0.98,
    halfWidth,
    height * 0.84,
    halfWidth,
    height * 0.56,
  );
  shape.lineTo(halfWidth, 0);
  shape.lineTo(-halfWidth, 0);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: 0.018,
    bevelThickness: 0.018,
    curveSegments: 20,
  });
  geometry.center();
  return geometry;
}

function Mihrab({
  halfWidth = 0.82,
  height = 1.85,
  position = [0, 0, 0] as Vec3,
  color = GOLD,
}: {
  halfWidth?: number;
  height?: number;
  position?: Vec3;
  color?: string;
}) {
  const frame = useMemo(() => archGeometry(halfWidth, height, 0.16), [halfWidth, height]);
  const inner = useMemo(
    () => archGeometry(halfWidth * 0.78, height * 0.88, 0.06),
    [halfWidth, height],
  );
  useEffect(
    () => () => {
      frame.dispose();
      inner.dispose();
    },
    [frame, inner],
  );

  return (
    <group position={position}>
      <mesh geometry={frame}>
        <meshStandardMaterial
          color={color}
          metalness={0.95}
          roughness={0.24}
          envMapIntensity={1.4}
        />
      </mesh>
      {/* تجويف المحراب: سطح داكن يعطي إحساس العمق */}
      <mesh geometry={inner} position={[0, 0, 0.11]}>
        <meshStandardMaterial
          color="#0a0906"
          metalness={0.35}
          roughness={0.55}
          emissive={new THREE.Color(GOLD_DARK)}
          emissiveIntensity={0.14}
        />
      </mesh>
      {/* حافة ذهبية متوهجة داخل التجويف */}
      <mesh geometry={inner} position={[0, 0, 0.1]} scale={1.045}>
        <meshBasicMaterial color={GOLD_LIGHT} transparent opacity={0.28} wireframe />
      </mesh>
    </group>
  );
}

/** نجمة إسلامية مجسمة (ثمانية رؤوس) تدور ببطء. */
function IslamicStar({
  position = [0, 0, 0] as Vec3,
  scale = 1,
  speed = 0.25,
  color = GOLD,
  wire = false,
}: {
  position?: Vec3;
  scale?: number;
  speed?: number;
  color?: string;
  wire?: boolean;
}) {
  const ref = useRef<THREE.Group>(null);
  useFrame((state) => {
    const group = ref.current;
    if (!group) return;
    group.rotation.y = state.clock.elapsedTime * speed;
    group.rotation.x = Math.sin(state.clock.elapsedTime * speed * 0.6) * 0.35;
    group.position.y = position[1] + Math.sin(state.clock.elapsedTime * 0.8 + position[0]) * 0.05;
  });
  return (
    <group ref={ref} position={position} scale={scale}>
      <mesh>
        <octahedronGeometry args={[0.34, 0]} />
        <meshStandardMaterial
          color={color}
          metalness={0.95}
          roughness={0.2}
          wireframe={wire}
          flatShading
        />
      </mesh>
      <mesh rotation={[0, Math.PI / 4, 0]}>
        <boxGeometry args={[0.3, 0.3, 0.3]} />
        <meshStandardMaterial
          color={GOLD_LIGHT}
          metalness={0.9}
          roughness={0.28}
          wireframe={wire}
          transparent
          opacity={wire ? 0.6 : 0.85}
        />
      </mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.48, 0.012, 8, 64]} />
        <meshBasicMaterial color={GOLD_LIGHT} transparent opacity={0.5} />
      </mesh>
    </group>
  );
}

/** غبار ذهبي متحرك (Points) — أخف عنصر في المشهد. */
function GoldDust({
  count = 100,
  spread = 4.2,
  height = 3.4,
  size = 0.022,
  speed = 0.06,
  opacity = 0.75,
}: {
  count?: number;
  spread?: number;
  height?: number;
  size?: number;
  speed?: number;
  opacity?: number;
}) {
  const ref = useRef<THREE.Points>(null);
  const positions = useMemo(() => {
    const random = rng(20261208);
    const array = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      array[i * 3] = (random() - 0.5) * spread;
      array[i * 3 + 1] = random() * height - 0.6;
      array[i * 3 + 2] = (random() - 0.5) * spread * 0.7;
    }
    return array;
  }, [count, spread, height]);

  useFrame((state) => {
    const points = ref.current;
    if (!points) return;
    points.rotation.y = state.clock.elapsedTime * speed * 0.4;
    points.position.y = Math.sin(state.clock.elapsedTime * speed) * 0.06;
  });

  return (
    <points ref={ref}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial
        color={GOLD_LIGHT}
        size={size}
        sizeAttenuation
        transparent
        opacity={opacity}
        depthWrite={false}
        blending={THREE.AdditiveBlending}
      />
    </points>
  );
}

function Lights({ intensity = 1 }: { intensity?: number }) {
  return (
    <>
      <ambientLight intensity={0.35 * intensity} color="#3a2f1c" />
      <directionalLight
        position={[3.4, 4.6, 3.2]}
        intensity={2.1 * intensity}
        color="#ffe6ae"
      />
      <directionalLight position={[-3.8, 1.6, -2]} intensity={0.9 * intensity} color={GOLD} />
      <pointLight position={[0, 1.1, 2.1]} intensity={12 * intensity} color={GOLD_LIGHT} distance={7} decay={2} />
      <pointLight position={[-2.2, -0.4, 1.2]} intensity={6 * intensity} color="#b8862a" distance={6} decay={2} />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* المشهد البطولي (الرئيسية)                                           */
/* ------------------------------------------------------------------ */

function HeroContent({
  tier,
  reduced,
}: {
  tier: QualityTier;
  reduced: boolean;
}) {
  const q = qualityFor(tier);
  return (
    <>
      {q.environment ? <StudioEnvironment intensity={0.9} /> : null}
      <Lights intensity={tier === "low" ? 0.85 : 1} />
      <ParallaxGroup amount={reduced ? 0 : 0.16} enabled={!reduced}>
        <group position={[-0.18, -0.3, 0]} scale={0.74} rotation={[0, -0.16, 0]}>
          {/* أرضية معدنية تعكس القبة */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]}>
            <circleGeometry args={[2.9, 64]} />
            <meshStandardMaterial
              color="#14110c"
              metalness={0.92}
              roughness={0.28}
              envMapIntensity={0.7}
            />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.0, 0]}>
            <ringGeometry args={[2.34, 2.42, 96]} />
            <meshBasicMaterial color={GOLD} transparent opacity={0.45} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.0, 0]}>
            <ringGeometry args={[1.9, 1.94, 96]} />
            <meshBasicMaterial color={GOLD_LIGHT} transparent opacity={0.22} />
          </mesh>

          {/* منصة */}
          <mesh position={[0, 0.09, 0]}>
            <cylinderGeometry args={[1.62, 1.7, 0.18, 64]} />
            <meshStandardMaterial color="#1b1710" metalness={0.7} roughness={0.42} />
          </mesh>
          <mesh position={[0, 0.2, 0]}>
            <cylinderGeometry args={[1.5, 1.56, 0.06, 64]} />
            <meshStandardMaterial color={GOLD_DARK} metalness={0.95} roughness={0.3} />
          </mesh>

          {/* المحراب والقبة */}
          <Mihrab position={[0, 1.0, 0.1]} halfWidth={0.8} height={1.8} />
          <Dome position={[0, 1.98, 0]} scale={0.52} />

          {/* مآذن جانبية */}
          {[-1.32, 1.32].map((x) => (
            <group key={x} position={[x, 0.28, 0]}>
              <mesh position={[0, 0.9, 0]}>
                <cylinderGeometry args={[0.075, 0.095, 1.8, 18]} />
                <meshStandardMaterial color={GOLD_DARK} metalness={0.9} roughness={0.3} />
              </mesh>
              <mesh position={[0, 1.83, 0]}>
                <cylinderGeometry args={[0.13, 0.11, 0.12, 18]} />
                <meshStandardMaterial color={GOLD} metalness={0.95} roughness={0.22} />
              </mesh>
              <mesh position={[0, 1.99, 0]}>
                <coneGeometry args={[0.08, 0.2, 16]} />
                <meshStandardMaterial color={GOLD_LIGHT} metalness={1} roughness={0.18} />
              </mesh>
            </group>
          ))}
        </group>

        <IslamicStar position={[-1.75, 1.35, 0.7]} scale={0.72} speed={0.22} />
        {q.stars > 1 ? (
          <IslamicStar position={[1.78, 1.72, 0.5]} scale={0.56} speed={-0.18} wire />
        ) : null}
        {q.stars > 2 ? (
          <IslamicStar position={[1.45, 0.55, 1.15]} scale={0.34} speed={0.3} />
        ) : null}
        {q.stars > 3 ? (
          <IslamicStar position={[-1.5, 0.5, 1.1]} scale={0.28} speed={-0.34} wire />
        ) : null}
      </ParallaxGroup>
      <GoldDust count={q.particles} height={3.2} spread={4.6} />
    </>
  );
}

export function HeroScene({ tier, reduced }: { tier: QualityTier; reduced: boolean }) {
  return <HeroContent tier={tier} reduced={reduced} />;
}

/* ------------------------------------------------------------------ */
/* الخلفية المحيطة (كل الشاشات)                                        */
/* ------------------------------------------------------------------ */

function AmbientContent({ tier, reduced }: { tier: QualityTier; reduced: boolean }) {
  const q = qualityFor(tier);
  return (
    <>
      <Lights intensity={0.55} />
      <ParallaxGroup amount={reduced ? 0 : 0.08} enabled={!reduced}>
        <group position={[0, 0.85, -1.4]}>
          <Mihrab position={[0, 0, 0]} halfWidth={1.45} height={3.3} color="#3a2f1a" />
        </group>
        <IslamicStar position={[-2.3, 1.5, 0.4]} scale={0.5} speed={0.12} color={GOLD_DARK} wire />
        <IslamicStar position={[2.4, 0.6, 0.8]} scale={0.36} speed={-0.15} color={GOLD_DARK} wire />
        {q.stars > 2 ? (
          <IslamicStar position={[2.05, 2.15, -0.6]} scale={0.24} speed={0.18} color={GOLD_DARK} />
        ) : null}
        <group position={[0, -1.55, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[2.1, 2.12, 96]} />
          <meshBasicMaterial color={GOLD} transparent opacity={0.1} />
        </group>
      </ParallaxGroup>
      <GoldDust count={Math.round(q.particles * 0.6)} spread={7} height={4.6} size={0.018} speed={0.03} opacity={0.45} />
    </>
  );
}

export function AmbientScene({ tier, reduced }: { tier: QualityTier; reduced: boolean }) {
  return <AmbientContent tier={tier} reduced={reduced} />;
}

/* ------------------------------------------------------------------ */
/* كأس التتويج                                                         */
/* ------------------------------------------------------------------ */

function TrophyMesh({ outcome }: { outcome: "win" | "lose" | "draw" }) {
  const palette =
    outcome === "win"
      ? { body: GOLD, rim: GOLD_LIGHT, dark: GOLD_DARK, roughness: 0.18 }
      : outcome === "draw"
        ? { body: "#c9ced6", rim: "#eef2f7", dark: "#7c828c", roughness: 0.16 }
        : { body: "#9a7440", rim: "#c79a55", dark: "#5d4526", roughness: 0.34 };

  const cupProfile = useMemo(() => {
    const points: THREE.Vector2[] = [
      new THREE.Vector2(0.02, 0),
      new THREE.Vector2(0.16, 0.01),
      new THREE.Vector2(0.2, 0.06),
      new THREE.Vector2(0.22, 0.34),
      new THREE.Vector2(0.3, 0.62),
      new THREE.Vector2(0.38, 0.82),
      new THREE.Vector2(0.44, 0.92),
      new THREE.Vector2(0.43, 0.96),
    ];
    return points;
  }, []);

  return (
    <group position={[0, -0.62, 0]} scale={1.12}>
      {/* القاعدة */}
      <mesh position={[0, 0.035, 0]}>
        <cylinderGeometry args={[0.34, 0.38, 0.07, 48]} />
        <meshStandardMaterial color={palette.dark} metalness={0.95} roughness={0.3} />
      </mesh>
      <mesh position={[0, 0.12, 0]}>
        <cylinderGeometry args={[0.26, 0.32, 0.11, 48]} />
        <meshStandardMaterial color={palette.body} metalness={0.98} roughness={palette.roughness} />
      </mesh>
      <mesh position={[0, 0.19, 0]}>
        <cylinderGeometry args={[0.22, 0.24, 0.04, 48]} />
        <meshStandardMaterial color={palette.rim} metalness={1} roughness={0.12} />
      </mesh>
      {/* الساق */}
      <mesh position={[0, 0.34, 0]}>
        <cylinderGeometry args={[0.055, 0.075, 0.3, 24]} />
        <meshStandardMaterial color={palette.body} metalness={1} roughness={palette.roughness} />
      </mesh>
      <mesh position={[0, 0.5, 0]}>
        <sphereGeometry args={[0.09, 24, 18]} />
        <meshStandardMaterial color={palette.rim} metalness={1} roughness={0.12} />
      </mesh>
      {/* الكأس */}
      <mesh position={[0, 0.72, 0]}>
        <latheGeometry args={[cupProfile, 56]} />
        <meshStandardMaterial
          color={palette.body}
          metalness={1}
          roughness={palette.roughness}
          side={THREE.DoubleSide}
          envMapIntensity={1.6}
        />
      </mesh>
      <mesh position={[0, 1.16, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.31, 0.028, 12, 64]} />
        <meshStandardMaterial color={palette.rim} metalness={1} roughness={0.1} />
      </mesh>
      {/* المقبضان */}
      {[-1, 1].map((side) => (
        <mesh
          key={side}
          position={[side * 0.42, 0.86, 0]}
          rotation={[0, side > 0 ? 0.1 : -0.1, side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5]}
        >
          <torusGeometry args={[0.17, 0.035, 12, 40, Math.PI * 1.15]} />
          <meshStandardMaterial color={palette.rim} metalness={1} roughness={0.16} />
        </mesh>
      ))}
      {/* نجمة التتويج */}
      <group position={[0, 1.38, 0]}>
        <mesh>
          <octahedronGeometry args={[0.14, 0]} />
          <meshStandardMaterial
            color={palette.rim}
            metalness={1}
            roughness={0.1}
            emissive={new THREE.Color(palette.body)}
            emissiveIntensity={0.25}
          />
        </mesh>
      </group>
    </group>
  );
}

function TrophyContent({
  outcome,
  tier,
  reduced,
}: {
  outcome: "win" | "lose" | "draw";
  tier: QualityTier;
  reduced: boolean;
}) {
  const q = qualityFor(tier);
  const ref = useRef<THREE.Group>(null);
  useFrame((state, delta) => {
    const group = ref.current;
    if (!group || reduced) return;
    const speed = outcome === "win" ? 0.55 : 0.32;
    group.rotation.y += Math.min(delta, 0.05) * speed;
    group.position.y = Math.sin(state.clock.elapsedTime * 0.9) * 0.025;
  });

  const accent = outcome === "win" ? GOLD_LIGHT : outcome === "draw" ? "#dfe4ec" : "#c79a55";

  return (
    <>
      {q.environment ? <StudioEnvironment intensity={1.05} /> : null}
      <Lights intensity={1.15} />
      <group ref={ref}>
        <TrophyMesh outcome={outcome} />
      </group>
      <GoldDust
        count={Math.round(q.particles * 0.7)}
        spread={2.6}
        height={2.4}
        size={0.02}
        speed={0.14}
        opacity={0.85}
      />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.83, 0]}>
        <ringGeometry args={[0.55, 0.62, 72]} />
        <meshBasicMaterial color={accent} transparent opacity={0.35} />
      </mesh>
    </>
  );
}

export function TrophyScene({
  outcome,
  tier,
  reduced,
}: {
  outcome: "win" | "lose" | "draw";
  tier: QualityTier;
  reduced: boolean;
}) {
  return <TrophyContent outcome={outcome} tier={tier} reduced={reduced} />;
}
