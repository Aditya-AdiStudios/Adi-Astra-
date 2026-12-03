import React from "react";

export type AdiLogoState = "analyzing" | "responding" | "generating" | "completed" | "idle" | "full";

export interface AdiLogoProps {
  state?: AdiLogoState;
  isAnalyzing?: boolean;
  isGenerating?: boolean;
  isIdle?: boolean;
  className?: string;
  sparkClassName?: string;
  swirlClassName?: string;
  style?: React.CSSProperties;
  onClick?: () => void;
  title?: string;
}

// Spark path coordinates
const SPARK_PATH = "M636.0,763.4L634.0,752.2L631.5,741.0L626.3,726.0L621.5,715.0L616.4,705.0L608.1,692.0L599.0,680.3L590.5,671.0L581.7,663.0L572.9,656.0L564.0,649.9L550.0,641.9L539.0,636.8L525.0,631.8L514.0,628.6L495.6,625.0L500.0,623.8L513.0,621.4L528.0,617.1L541.0,612.1L551.0,607.4L562.0,601.3L574.0,593.3L585.0,584.3L592.7,577.0L601.1,568.0L607.3,560.0L615.2,548.0L620.4,538.0L625.4,527.0L630.4,513.0L633.5,501.0L636.0,487.0L637.0,488.8L639.7,503.0L642.9,515.0L644.6,520.0L651.7,537.0L660.7,553.0L664.9,559.0L676.9,574.0L683.0,580.5L693.0,589.7L699.0,594.5L713.0,603.3L725.0,609.5L736.0,614.3L751.0,619.4L759.0,621.4L776.8,625.0L764.0,627.5L751.0,630.7L739.0,634.7L729.0,638.9L717.0,644.8L704.0,652.7L697.0,657.6L686.0,666.4L676.7,676.0L664.8,691.0L657.7,702.0L651.6,713.0L643.6,732.0L639.9,745.0L637.2,759.0Z";

// GPU Hardware-Accelerated Interactive Dynamic Logo
// Handles State 1 (Analyzing), State 2 (Responding), and State 3 (Completed) in one unified persistent tree.
// CSS transforms run on GPU Compositor layers with 0% main thread CPU overhead and silky-smooth transitions.
const DynamicAdiLogo: React.FC<{
  isAnalyzing: boolean;
  isGenerating: boolean;
  isIdle: boolean;
}> = React.memo(({ isAnalyzing, isGenerating, isIdle }) => {
  return (
    <div className="relative w-full h-full select-none overflow-visible">
      {/* Layer 1: Swirl Components (GPU-Accelerated CSS Spin during Analyzing, hidden when Completed) */}
      <div
        className={`absolute inset-0 transition-opacity duration-350 ease-out ${
          isIdle ? "opacity-0 pointer-events-none" : "opacity-100"
        } ${isAnalyzing ? "adi-gpu-swirl-spin" : ""}`}
        style={{
          transformOrigin: "50.72% 49.84%",
          willChange: isAnalyzing ? "transform" : "auto",
        }}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 1254 1254"
          className="w-full h-full overflow-visible"
          style={{ background: "transparent" }}
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="adi-gpu-g0" x1="531" y1="767" x2="838" y2="152" gradientUnits="userSpaceOnUse">
              <stop offset="0.02" stopColor="#1b22e3" />
              <stop offset="0.45" stopColor="#480af0" />
              <stop offset="0.85" stopColor="#8c20fa" />
            </linearGradient>
            <linearGradient id="adi-gpu-g1" x1="1095" y1="754" x2="508" y2="498" gradientUnits="userSpaceOnUse">
              <stop offset="0.02" stopColor="#a202b6" />
              <stop offset="0.50" stopColor="#d61be3" />
              <stop offset="0.95" stopColor="#fd49a8" />
            </linearGradient>
            <linearGradient id="adi-gpu-g2" x1="496" y1="923" x2="206" y2="444" gradientUnits="userSpaceOnUse">
              <stop offset="0.02" stopColor="#0052D4" />
              <stop offset="0.50" stopColor="#0094fc" />
              <stop offset="0.95" stopColor="#22b0f9" />
            </linearGradient>
            <linearGradient id="adi-gpu-g3" x1="632" y1="1083" x2="967" y2="758" gradientUnits="userSpaceOnUse">
              <stop offset="0.02" stopColor="#9333ea" />
              <stop offset="0.50" stopColor="#db2777" />
              <stop offset="0.95" stopColor="#fc1584" />
            </linearGradient>
          </defs>

          <g id="swirl-parts" className="swirl-parts">
            {/* 9 Accent Circles */}
            <circle cx="973" cy="240" r="35" fill="#f717b0" opacity="0.9" />
            <circle cx="291" cy="259" r="33" fill="#3889fb" opacity="0.9" />
            <circle cx="1059" cy="334" r="14" fill="#fc1584" opacity="0.9" />
            <circle cx="219" cy="375" r="14" fill="#0f51fb" opacity="0.9" />
            <circle cx="1138" cy="467" r="13" fill="#fd3bb4" opacity="0.9" />
            <circle cx="168" cy="824" r="15" fill="#3b82f6" opacity="0.9" />
            <circle cx="1071" cy="831" r="14" fill="#ec4899" opacity="0.9" />
            <circle cx="260" cy="945" r="37" fill="#0052D4" opacity="0.9" />
            <circle cx="1020" cy="964" r="39" fill="#db2777" opacity="0.9" />

            {/* 4 Swirl Petals */}
            <path
              d="M531.5,767.0L526.0,765.5L509.3,759.3L496.8,753.7L482.2,746.3L469.0,738.5L457.7,730.8L449.1,724.4L438.6,715.9L428.1,706.5L418.5,697.0L401.9,678.6L394.1,668.4L385.1,655.4L378.8,645.7L370.5,631.0L362.9,615.6L356.7,600.8L348.7,577.8L345.8,567.7L342.6,553.9L338.5,530.0L337.4,520.0L336.3,503.0L336.4,476.0L338.5,452.0L341.3,435.0L344.5,420.1L348.7,404.3L353.5,389.1L363.0,364.5L374.6,340.1L388.0,316.5L395.1,305.6L404.5,292.0L413.7,280.2L425.1,266.6L434.7,256.2L443.1,247.6L464.6,228.1L476.2,218.7L492.3,206.8L506.7,197.2L517.9,190.4L541.3,177.8L557.6,170.1L572.3,163.8L597.2,154.7L624.5,147.0L653.3,140.8L666.2,138.8L683.1,136.8L699.0,135.6L719.0,135.1L741.0,135.6L758.9,136.8L775.9,138.7L789.8,140.8L810.9,144.7L834.9,150.7L837.9,151.6L838.9,152.6L837.0,153.2L813.1,154.7L797.1,156.7L784.2,158.7L770.0,161.5L756.3,164.8L735.3,170.8L715.3,177.7L686.4,189.9L662.6,202.1L651.2,208.7L637.1,217.6L622.2,227.7L606.3,239.8L587.2,255.6L568.5,273.0L551.1,291.6L535.1,310.6L526.0,322.5L516.5,336.0L507.0,350.5L499.9,362.4L487.7,385.2L474.1,415.6L464.2,442.7L457.6,465.1L451.7,491.1L447.8,516.1L445.5,540.0L444.9,555.0L445.0,568.8L445.7,585.0L446.8,596.9L448.7,610.9L451.0,623.5L457.8,649.8L464.5,669.0L468.9,679.7L476.0,694.5L488.3,716.2L499.5,732.0L511.7,746.8L520.6,755.9L531.2,765.3L531.9,766.2Z"
              fill="url(#adi-gpu-g0)"
            />
            <path
              d="M1095.7,754.1L1095.0,751.7L1094.3,741.0L1092.6,725.0L1089.6,708.0L1085.5,691.0L1081.4,677.1L1076.2,662.3L1069.7,646.8L1065.0,636.5L1053.3,614.2L1045.0,600.5L1029.5,579.0L1021.5,569.0L1007.5,553.0L992.4,537.1L982.2,527.3L967.0,513.5L950.4,500.1L925.4,482.1L903.3,468.2L877.3,454.2L856.1,444.3L840.5,438.0L828.7,433.8L805.7,426.9L777.9,420.6L752.9,416.8L728.0,414.8L708.0,414.5L687.1,415.7L664.1,418.6L644.0,422.5L622.6,428.1L604.1,434.6L582.0,444.5L561.4,455.9L542.9,468.4L525.7,482.2L509.4,497.9L508.5,498.5L507.9,498.3L508.1,496.5L510.1,491.6L517.2,476.7L525.6,461.1L536.3,443.8L548.0,427.5L560.2,412.7L567.2,404.7L582.7,389.1L594.8,378.4L611.0,365.5L622.7,357.2L636.9,348.4L653.7,339.2L666.5,333.0L680.6,327.1L696.0,321.5L711.4,316.9L725.1,313.6L742.0,310.5L759.0,308.3L774.0,307.3L790.0,307.1L805.8,307.9L822.9,309.7L839.1,312.3L856.3,316.2L873.5,321.0L888.4,326.1L902.6,331.9L920.9,340.5L935.8,348.7L950.7,357.8L962.5,366.0L973.3,374.2L983.8,382.7L993.9,391.6L1006.7,403.8L1016.4,414.1L1024.8,423.7L1033.7,434.7L1048.1,454.3L1058.8,470.7L1067.3,485.2L1072.5,494.9L1079.4,509.1L1089.6,533.8L1097.9,558.6L1105.1,587.4L1109.3,614.1L1111.2,634.0L1111.6,643.0L1111.8,660.0L1111.4,671.0L1110.4,685.0L1108.2,702.8L1106.3,714.8L1103.8,727.3L1099.0,745.5Z"
              fill="url(#adi-gpu-g1)"
            />
            <path
              d="M496.4,923.0L477.0,922.4L456.1,920.3L438.1,917.3L416.3,912.2L397.2,906.3L381.3,900.2L362.0,891.5L344.3,882.2L331.9,874.6L321.0,867.5L306.0,856.5L289.2,842.4L273.3,827.2L259.4,812.1L249.3,800.2L233.6,778.9L224.2,764.3L212.0,742.5L201.6,720.9L193.7,700.8L187.6,682.9L182.5,664.0L178.6,645.9L175.5,626.0L173.6,604.0L173.1,584.0L173.6,564.0L175.6,544.0L178.7,524.2L183.7,502.2L188.9,484.4L196.9,462.4L203.0,448.5L205.0,444.5L206.1,443.5L206.6,444.3L206.7,446.0L206.6,477.0L207.8,493.9L209.7,507.9L211.7,518.9L214.9,533.6L217.8,544.7L225.3,567.2L233.6,586.9L239.5,599.0L247.1,613.4L259.8,634.7L268.3,647.2L277.7,659.8L285.7,669.8L296.8,682.7L313.9,700.6L334.2,719.3L345.6,728.9L355.7,736.8L379.3,753.2L403.7,767.8L426.9,779.6L449.4,789.1L463.4,794.1L474.1,797.4L497.9,803.6L512.0,806.5L529.1,809.2L551.0,811.4L565.1,812.1L576.0,812.2L600.0,811.2L625.8,808.3L637.8,806.2L651.7,803.2L663.5,800.0L678.8,795.3L700.4,786.9L718.7,778.2L735.4,768.8L745.8,762.3L754.7,756.2L769.3,744.8L781.4,733.9L790.4,724.9L791.3,724.3L791.9,724.5L791.2,727.7L784.9,742.4L778.0,756.5L771.5,768.0L765.8,777.3L758.9,787.4L744.6,806.1L729.4,822.9L713.2,838.6L697.3,851.9L676.6,867.1L657.0,879.5L634.8,891.3L609.6,902.1L599.4,905.9L590.3,908.8L565.9,915.4L545.9,919.3L530.9,921.3L520.0,922.3Z"
              fill="url(#adi-gpu-g2)"
            />
            <path
              d="M632.4,1083.1L615.0,1083.6L591.0,1083.3L575.0,1082.3L548.1,1079.3L524.4,1075.1L511.2,1072.3L494.4,1068.1L469.8,1060.7L455.1,1055.4L453.8,1054.8L453.3,1054.1L454.2,1053.7L456.0,1053.5L482.0,1053.3L498.0,1052.4L509.9,1051.2L531.6,1048.1L554.6,1043.1L580.3,1035.8L601.5,1028.0L624.0,1018.5L638.7,1011.2L655.6,1002.1L680.8,986.4L703.5,970.0L722.5,954.0L739.5,938.0L756.3,919.8L772.0,900.5L786.0,880.5L800.8,856.3L813.3,831.8L823.2,808.7L831.9,783.4L835.3,771.8L839.3,755.8L842.1,742.6L844.3,729.9L847.2,704.0L848.3,677.0L847.4,652.0L845.1,629.4L842.3,612.1L839.2,597.2L836.2,585.2L833.2,575.3L825.7,554.8L821.1,544.4L816.5,535.0L810.4,524.1L803.9,513.6L790.9,495.6L781.1,484.4L773.8,476.8L773.2,475.4L773.8,475.1L781.7,477.8L793.3,483.2L807.8,490.7L817.8,496.7L832.4,506.1L842.8,513.7L855.7,523.8L865.3,532.2L873.5,540.0L883.8,550.7L890.5,558.1L901.3,571.2L911.8,585.7L918.6,595.9L930.8,616.7L941.3,638.2L947.7,653.8L951.7,664.8L959.3,691.2L962.1,704.3L964.2,716.1L966.0,730.4L967.1,744.1L967.4,758.0L967.1,773.0L965.0,796.6L963.0,810.6L960.1,825.7L953.0,851.6L945.1,873.6L934.8,896.3L927.9,909.4L919.3,923.8L905.4,943.9L895.8,956.3L888.9,964.4L878.4,975.9L867.9,986.4L856.9,996.4L846.4,1004.9L836.3,1012.8L823.9,1021.4L810.5,1030.0L800.3,1035.8L776.6,1048.1L762.0,1054.5L749.7,1059.2L724.9,1067.3L710.6,1071.1L692.7,1075.1L663.7,1080.0L646.7,1082.1Z"
              fill="url(#adi-gpu-g3)"
            />
          </g>
        </svg>
      </div>

      {/* Layer 2: Center Middle Spark */}
      {/* Uses native spark viewBox="485 476 302 298" for 100% pin-sharp vector resolution at any display DPI. */}
      {/* Scaling from scale(0.24) inside the swirl to scale(0.88) on completed never exceeds native scale, preventing GPU bitmap blur. */}
      <div
        className="absolute w-full h-full pointer-events-none flex items-center justify-center"
        style={{
          left: "50.72%",
          top: "49.84%",
          transform: isIdle
            ? "translate(-50%, -50%) scale(0.88)"
            : "translate(-50%, -50%) scale(0.24)",
          transition: "transform 0.45s cubic-bezier(0.34, 1.56, 0.64, 1)",
          transformOrigin: "center center",
        }}
      >
        <div
          className={`w-full h-full flex items-center justify-center ${
            isGenerating ? "adi-gpu-spark-spin" : ""
          }`}
          style={{
            transformOrigin: "50% 50%",
            willChange: isGenerating ? "transform" : "auto",
          }}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="485 476 302 298"
            className="w-full h-full overflow-visible"
            style={{ background: "transparent" }}
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="adi-gpu-spark-sg" gradientUnits="userSpaceOnUse" x1="495.6" y1="625.0" x2="776.8" y2="625.0">
                <stop offset="0.05" stopColor="#3889fb" />
                <stop offset="0.20" stopColor="#0f51fb" />
                <stop offset="0.35" stopColor="#362ffb" />
                <stop offset="0.50" stopColor="#8c20fa" />
                <stop offset="0.65" stopColor="#e919ca" />
                <stop offset="0.80" stopColor="#fd3bb4" />
                <stop offset="0.95" stopColor="#fd5cc1" />
              </linearGradient>
            </defs>
            <g className="adi-clean-spark">
              <path d={SPARK_PATH} fill="url(#adi-gpu-spark-sg)" />
            </g>
          </svg>
        </div>
      </div>
    </div>
  );
});

const AdiLogoBase: React.FC<AdiLogoProps> = ({
  state = "full",
  isAnalyzing: propAnalyzing,
  isGenerating: propGenerating,
  isIdle: propIdle,
  className = "w-8 h-8",
  style,
  onClick,
  title = "Adi AI",
}) => {
  // Determine state-based flags
  const isAnalyzing = propAnalyzing ?? (state === "analyzing");
  const isGenerating = propGenerating ?? (state === "generating" || state === "responding");
  const isIdle = propIdle ?? (state === "completed" || state === "idle");
  const isDynamicState = isAnalyzing || isGenerating || isIdle;

  // Active / Animated / Completed States (Message avatars & dynamic indicators)
  // Uses unified GPU-accelerated CSS layer transforms - 0 DOM unmount thrashing, 0% CPU overhead, smooth 60fps
  if (isDynamicState) {
    return (
      <div
        className={`inline-flex items-center justify-center relative overflow-visible ${className}`}
        style={{ background: "transparent", ...style }}
        onClick={onClick}
        title={title}
        role="img"
        aria-label={title}
      >
        <DynamicAdiLogo
          isAnalyzing={isAnalyzing}
          isGenerating={isGenerating}
          isIdle={isIdle}
        />
      </div>
    );
  }

  // State: Full Logo (Default / Static in Menus, Splash, Top bar, Settings)
  // Renders the user's updated logo.svg directly with 100% transparency
  return (
    <div
      className={`inline-flex items-center justify-center relative ${className}`}
      style={{
        background: "transparent",
        ...style,
      }}
      onClick={onClick}
      title={title}
      role="img"
      aria-label={title}
    >
      <img
        src="/logo.svg"
        alt={title}
        className="w-full h-full object-contain pointer-events-none select-none"
        style={{
          background: "transparent",
        }}
      />
    </div>
  );
};

// React.memo with custom comparison ensures AdiLogo ONLY re-renders when animation flags change,
// COMPLETELY PREVENTING re-renders while high-frequency tokens stream into message bubbles!
export const AdiLogo = React.memo(AdiLogoBase, (prev, next) => {
  return (
    prev.state === next.state &&
    prev.isAnalyzing === next.isAnalyzing &&
    prev.isGenerating === next.isGenerating &&
    prev.isIdle === next.isIdle &&
    prev.className === next.className &&
    prev.title === next.title
  );
});
