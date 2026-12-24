/**
 * Minimalist Literal Outline Silhouette Cast (180x260 coordinate space).
 * Pure single-line / architectural outline paths (fill="none") tailored for
 * the Personal Finance & IDX AI Trading Desk aesthetic.
 */

export const CAST_VIEWBOX = "0 0 180 260";

const CHAR_STROKE = {
  deepseek: "#14b8a6",
  nvidia: "#22c55e",
  gemini: "#38bdf8",
  zai: "#a78bfa",
  rifqi: "#f59e0b",
  laura: "#f59e0b"
};

function buildOutlinePoses({
  color,
  hairFront = "",
  hairSide = "",
  hairBack = "",
  collarFront = "",
  collarSide = "",
  accessoryFront = "",
  accessorySide = "",
  slim = false
}) {
  const sL = slim ? 53 : 48;
  const sR = slim ? 127 : 132;
  const wL = slim ? 66 : 62;
  const wR = slim ? 114 : 118;
  const hL = slim ? 60 : 57;
  const hR = slim ? 120 : 123;

  const headFront =
    "M73 39 C73 25, 80 19, 90 19 C100 19, 107 25, 107 39 C107 52, 99 61, 90 61 C81 61, 73 52, 73 39 Z";

  const torsoBase = `M83 60 L83 71 C70 73, ${sL + 4} 78, ${sL} 90 L${wL} 146 L${hL} 184 L${hR} 184 L${wR} 146 L${sR} 90 C${sR - 4} 78, 110 73, 97 71 L97 60`;

  const legsFront = `M${hL + 6} 184 L${hL + 9} 244 C${hL + 9} 248, ${hL + 20} 248, ${hL + 22} 245 L88 194 L92 194 L${hR - 22} 245 C${hR - 20} 248, ${hR - 9} 248, ${hR - 9} 244 L${hR - 6} 184`;

  const makePaths = (extra = []) =>
    [
      { d: headFront, s: color, role: "primary" },
      hairFront ? { d: hairFront, s: color, role: "detail" } : null,
      accessoryFront ? { d: accessoryFront, s: color, role: "detail" } : null,
      { d: torsoBase, s: color, role: "primary" },
      collarFront ? { d: collarFront, s: color, role: "detail" } : null,
      { d: legsFront, s: color, role: "primary" },
      ...extra
    ].filter(Boolean);

  const front = {
    headY: 20,
    paths: makePaths([
      { d: `M${sL} 90 C${sL - 8} 106, ${sL - 9} 128, ${sL - 4} 146`, s: color, role: "primary" },
      { d: `M${sR} 90 C${sR + 8} 106, ${sR + 9} 128, ${sR + 4} 146`, s: color, role: "primary" }
    ])
  };

  const present = {
    headY: 20,
    paths: makePaths([
      { d: `M${sL} 90 C${sL - 8} 106, ${sL - 8} 128, ${sL - 3} 145`, s: color, role: "primary" },
      {
        d: `M${sR} 90 C${sR + 10} 102, ${sR + 18} 112, ${sR + 22} 104 C${sR + 26} 96, ${sR + 24} 84, ${sR + 28} 76`,
        s: color,
        role: "primary"
      }
    ])
  };

  const action = {
    headY: 20,
    paths: makePaths([
      {
        d: `M${sL} 90 C${sL - 10} 104, ${sL - 12} 120, ${sL - 2} 130 L${sL + 18} 126`,
        s: color,
        role: "primary"
      },
      {
        d: `M${sR} 90 C${sR + 11} 104, ${sR + 14} 118, ${sR + 6} 126 L${sR - 14} 110`,
        s: color,
        role: "primary"
      }
    ])
  };

  const side = {
    headY: 20,
    paths: [
      // Profile head facing right
      {
        d: "M74 37 C74 23, 84 18, 95 19 C104 20, 108 27, 107 34 L111 41 L107 43 L107 48 C106 55, 100 60, 91 60 C81 60, 74 51, 74 37 Z",
        s: color,
        role: "primary"
      },
      hairSide ? { d: hairSide, s: color, role: "detail" } : null,
      accessorySide ? { d: accessorySide, s: color, role: "detail" } : null,
      // Side torso & forward arm
      {
        d: "M82 59 L82 72 C72 75, 67 84, 67 96 L70 150 L72 184 L108 184 L109 148 L111 94 C111 82, 105 74, 96 71 L96 59",
        s: color,
        role: "primary"
      },
      collarSide ? { d: collarSide, s: color, role: "detail" } : null,
      {
        d: "M96 86 C108 98, 118 112, 134 118",
        s: color,
        role: "primary"
      },
      // Side legs
      {
        d: "M76 184 L80 245 C80 248, 92 248, 94 245 L91 184 M93 184 L99 245 C99 248, 111 248, 112 245 L105 184",
        s: color,
        role: "primary"
      }
    ].filter(Boolean)
  };

  const back = {
    headY: 20,
    paths: [
      {
        d: "M73 39 C73 24, 80 19, 90 19 C100 19, 107 24, 107 39 C107 52, 99 60, 90 60 C81 60, 73 52, 73 39 Z",
        s: color,
        role: "primary"
      },
      hairBack ? { d: hairBack, s: color, role: "detail" } : null,
      {
        d: `M82 59 L82 71 C70 73, ${sL + 4} 78, ${sL} 90 L${wL} 146 L${hL} 184 L${hR} 184 L${wR} 146 L${sR} 90 C${sR - 4} 78, 110 73, 98 71 L98 59`,
        s: color,
        role: "primary"
      },
      { d: `M${sL} 90 C${sL - 7} 106, ${sL - 7} 126, ${sL - 3} 144`, s: color, role: "primary" },
      { d: `M${sR} 90 C${sR + 7} 106, ${sR + 7} 126, ${sR + 3} 144`, s: color, role: "primary" },
      { d: legsFront, s: color, role: "primary" }
    ].filter(Boolean)
  };

  return { front, present, action, side, back };
}

export const SILHOUETTE_CAST_POSES = {
  deepseek: buildOutlinePoses({
    color: CHAR_STROKE.deepseek,
    hairFront: "M75 31 C80 22, 99 22, 105 31",
    hairSide: "M75 33 C77 21, 95 19, 104 26",
    hairBack: "M75 44 C76 26, 104 26, 105 44",
    // Minimal architectural glasses outline + crisp lapel
    accessoryFront: "M78 36 H88 V42 H78 Z M92 36 H102 V42 H92 Z M88 38 H92",
    accessorySide: "M96 35 H106 V41 H96 Z M84 37 L96 37",
    collarFront: "M79 73 L90 95 L101 73",
    collarSide: "M95 73 L105 90"
  }),
  nvidia: buildOutlinePoses({
    color: CHAR_STROKE.nvidia,
    hairFront: "M74 33 C78 21, 94 20, 106 30",
    hairSide: "M74 34 C76 21, 94 19, 105 27",
    hairBack: "M74 43 C75 25, 105 25, 106 43",
    // Structured mandarin/high collar outline
    collarFront: "M82 69 L90 78 L98 69 M90 78 L90 108",
    collarSide: "M90 70 L98 86"
  }),
  gemini: buildOutlinePoses({
    color: CHAR_STROKE.gemini,
    hairFront: "M73 36 C75 21, 97 19, 106 33 C101 27, 84 26, 76 35",
    hairSide: "M74 37 C76 20, 96 19, 106 28",
    hairBack: "M73 46 C74 24, 106 24, 107 46",
    // Sleek open V-collar outline
    collarFront: "M81 72 L90 90 L99 72",
    collarSide: "M94 72 L104 86"
  }),
  zai: buildOutlinePoses({
    color: CHAR_STROKE.zai,
    hairFront: "M74 34 C77 22, 103 22, 106 34",
    hairSide: "M75 35 C77 21, 94 19, 105 27",
    hairBack: "M74 45 C75 25, 105 25, 106 45",
    // Minimal turtleneck + coat line
    collarFront: "M83 66 Q90 71 97 66 M84 73 L90 88 L96 73",
    collarSide: "M83 66 Q90 70 96 66"
  }),
  rifqi: buildOutlinePoses({
    color: CHAR_STROKE.rifqi,
    hairFront: "M74 33 C76 20, 99 18, 106 31 C100 26, 84 25, 76 32",
    hairSide: "M74 35 C76 20, 96 18, 105 27",
    hairBack: "M74 43 C75 24, 105 24, 106 43",
    collarFront: "M80 72 L90 88 L100 72 M90 88 L90 106",
    collarSide: "M95 72 L104 87"
  }),
  laura: buildOutlinePoses({
    color: CHAR_STROKE.laura,
    slim: true,
    // Graceful shoulder-length outline hair contour
    hairFront: "M73 36 C71 21, 82 18, 90 18 C98 18, 109 21, 107 36 C109 52, 111 66, 106 76 M73 36 C71 52, 69 66, 74 76",
    hairSide: "M74 37 C72 21, 92 18, 104 26 M74 37 C70 54, 71 68, 76 78",
    hairBack: "M73 36 C70 54, 71 70, 76 79 C84 82, 96 82, 104 79 C109 70, 110 54, 107 36",
    collarFront: "M81 73 Q90 84 99 73",
    collarSide: "M93 73 L103 82"
  })
};
