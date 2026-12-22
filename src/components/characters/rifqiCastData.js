// Hand-crafted 5-pose flat-business-people vector character for Rifqi,
// faithfully modeled on reference photo (thick jet-black side-swept hair, warm tan skin,
// subtle mustache/chin-hair shadow, lower-left lip mole, charcoal-black suit, white shirt & black tie).

const SHADOW_PATH = {
  d: "M 32 403 C 32 397.8 58 393.8 90 393.8 C 122 393.8 148 397.8 148 403 C 148 408.2 122 412.2 90 412.2 C 58 412.2 32 408.2 32 403 Z",
  f: "#d4d6da",
  sh: 1
};

function rifqiHeadFront(cx = 90, cy = 42) {
  const dx = cx - 90;
  const dy = cy - 42;
  const tr = (str) =>
    str.replace(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g, (_, x, y) => {
      const nx = Math.round((parseFloat(x) + dx) * 10) / 10;
      const ny = Math.round((parseFloat(y) + dy) * 10) / 10;
      return `${nx} ${ny}`;
    });
  // Helper for simple circle/ellipse/path coords manually offset when needed; we keep cx=90, cy=42 exact
  return [
    // Neck & collar shadow
    { d: tr("M 80 86 L 100 86 L 102 108 L 78 108 Z"), f: "#e09268" },
    { d: tr("M 80 88 C 85 95 95 95 100 88 L 100 97 C 94 100 86 100 80 97 Z"), f: "#cf7d53" },
    // Ears
    { d: tr("M 70 67 C 66.5 67 65 70.5 66 75 C 67 78.5 69.5 79.5 72 78.5 Z"), f: "#e3956b" },
    { d: tr("M 110 67 C 113.5 67 115 70.5 114 75 C 113 78.5 110.5 79.5 108 78.5 Z"), f: "#e3956b" },
    { d: tr("M 67.5 71 C 68.5 70 69.5 73 69 75.5"), f: "none", s: "#bd6d46", w: 1.1 },
    { d: tr("M 112.5 71 C 111.5 70 110.5 73 111 75.5"), f: "none", s: "#bd6d46", w: 1.1 },
    // Face silhouette (oval jaw & cheek contour matching photo)
    {
      d: tr("M 71 65 C 71 49 79 44 90 44 C 101 44 109 49 109 65 C 109 78 101 91 90 92 C 79 91 71 78 71 65 Z"),
      f: "#f6aa7e"
    },
    // Subtle cheek/jaw side shading
    {
      d: tr("M 96 46 C 104 49 109 55 109 65 C 109 78 101 91 90 92 C 97 86 102 76 102 64 C 102 55 99 49 96 46 Z"),
      f: "#eca074"
    },
    // Thick jet-black hair with soft textured fringe across forehead
    {
      d: tr("M 69 68 C 67 54 71 40 90 39 C 109 40 113 54 111 68 C 110 61 108 56 105 53 C 99 54 91 53 84 54 C 78 55 74 56 72 60 C 70.8 63 70 65.5 69 68 Z"),
      f: "#16181e"
    },
    // Soft hair texture wave highlight
    {
      d: tr("M 76 47 C 83 43 96 43 103 48 C 96 46 84 47 76 47 Z"),
      f: "#282c36"
    },
    {
      d: tr("M 75 51 C 82 49 92 50 99 52 C 91 52 82 52 75 51 Z"),
      f: "#282c36"
    },
    // Defined dark eyebrows
    { d: tr("M 75.5 62.5 Q 80.5 60 86 62"), f: "none", s: "#181a20", w: 1.8 },
    { d: tr("M 94 62 Q 99.5 60 104.5 62.5"), f: "none", s: "#181a20", w: 1.8 },
    // Expressive eyes
    { d: tr("M 77 67 C 79 65.4 83.5 65.4 85 67 C 83.5 68.5 79 68.5 77 67 Z"), f: "#ffffff" },
    { d: tr("M 95 67 C 96.5 65.4 101 65.4 103 67 C 101 68.5 96.5 68.5 95 67 Z"), f: "#ffffff" },
    { d: tr("M 79.4 67 C 79.4 65.9 80.3 65 81.4 65 C 82.5 65 83.4 65.9 83.4 67 C 83.4 68.1 82.5 69 81.4 69 C 80.3 69 79.4 68.1 79.4 67 Z"), f: "#111318" },
    { d: tr("M 96.6 67 C 96.6 65.9 97.5 65 98.6 65 C 99.7 65 100.6 65.9 100.6 67 C 100.6 68.1 99.7 69 98.6 69 C 97.5 69 96.6 68.1 96.6 67 Z"), f: "#111318" },
    // Nose bridge & tip shadow
    { d: tr("M 90 67 L 89 75 L 92 75.5"), f: "none", s: "#cf7d53", w: 1.2 },
    // Subtle natural mustache & chin-hair hint
    { d: tr("M 84.5 79.2 Q 90 77.6 95.5 79.2"), f: "none", s: "#6e4736", w: 0.9 },
    { d: tr("M 86 88.5 Q 90 90 94 88.5"), f: "none", s: "#6e4736", w: 0.9 },
    // Warm composed smile
    { d: tr("M 85 81.5 Q 90 84.2 95 81.5"), f: "none", s: "#8d4935", w: 1.45 },
    // Signature tiny mole below lower-left lip corner
    { d: tr("M 83.5 84.6 C 83.5 84.1 83.9 83.7 84.4 83.7 C 84.9 83.7 85.3 84.1 85.3 84.6 C 85.3 85.1 84.9 85.5 84.4 85.5 C 83.9 85.5 83.5 85.1 83.5 84.6 Z"), f: "#3b2218" }
  ];
}

export const RIFQI_CAST_POSES = {
  // 1. FRONT STANDING WITH BRIEFCASE
  front: {
    headY: 39.0,
    paths: [
      SHADOW_PATH,
      // Hands
      { d: "M 36 226 C 32 232 32 243 37 246 C 40 247 43 243 44 238 L 46 227 Z", f: "#f6aa7e" },
      { d: "M 134 226 L 144 226 L 146 240 C 145 245 141 247 137 245 C 134 242 134 234 134 226 Z", f: "#f6aa7e" },
      // Briefcase (charcoal with warm amber clasp)
      { d: "M 122 242 L 160 242 C 164 242 167 245 167 249 L 166 286 C 166 290 163 293 159 293 L 122 293 C 118 293 115 290 115 286 L 116 249 C 116 245 119 242 122 242 Z", f: "#272a34" },
      { d: "M 116 249 C 116 245 119 242 122 242 L 160 242 C 164 242 167 245 167 249 L 166 264 L 116 264 Z", f: "#343946" },
      { d: "M 133 242 C 133 234 149 234 149 242", f: "none", s: "#181a20", w: 3.0 },
      { d: "M 138 261 L 144 261 L 144 267 L 138 267 Z", f: "#f59e0b" },
      // Shoes
      { d: "M 53 386 L 74 386 L 76 398 C 76 402 68 403 58 403 C 49 403 44 401 44 397 C 44 393 49 389 53 386 Z", f: "#0e1116" },
      { d: "M 106 386 L 127 386 C 131 389 136 393 136 397 C 136 401 131 403 122 403 C 112 403 104 402 104 398 Z", f: "#0e1116" },
      // Trousers (left & right legs)
      { d: "M 53 212 L 88 212 L 83 388 L 53 388 Z", f: "#191c22" },
      { d: "M 92 212 L 127 212 L 127 388 L 97 388 Z", f: "#14171c" },
      { d: "M 86 212 L 94 212 L 92 246 L 88 246 Z", f: "#101216" },
      // Subtle trouser crease lines
      { d: "M 67 248 L 65 368", f: "none", s: "#272c36", w: 1.1 },
      { d: "M 113 248 L 115 368", f: "none", s: "#232730", w: 1.1 },
      // Shirt cuffs
      { d: "M 36 222 L 48 224 L 47 228 L 35 226 Z", f: "#f1f5f9" },
      { d: "M 132 224 L 145 222 L 146 226 L 133 228 Z", f: "#f1f5f9" },
      // Suit jacket & sleeves (charcoal-black tailored fit)
      { d: "M 48 118 C 52 109 64 105 78 103 L 102 103 C 116 105 128 109 132 118 L 146 223 L 131 225 L 123 158 L 129 224 L 51 224 L 57 158 L 49 225 L 34 223 Z", f: "#1d2028" },
      // Right side shading on jacket
      { d: "M 92 103 L 102 103 C 116 105 128 109 132 118 L 146 223 L 131 225 L 123 158 L 129 224 L 91 224 Z", f: "#161920" },
      // White dress shirt V
      { d: "M 77 103 L 103 103 L 90 166 Z", f: "#f8fafc" },
      // Shirt collar wings
      { d: "M 78 101 L 89 109 L 80 116 Z", f: "#e2e8f0" },
      { d: "M 102 101 L 91 109 L 100 116 Z", f: "#e2e8f0" },
      // Classic black tie
      { d: "M 86.5 108 L 93.5 108 L 92.2 115 L 87.8 115 Z", f: "#101217" },
      { d: "M 87.8 115 L 92.2 115 L 94.5 154 L 90 164 L 85.5 154 Z", f: "#101217" },
      // Tailored lapels
      { d: "M 77 103 L 68 124 L 77 132 L 73 140 L 89 167 Z", f: "#2a2f3a" },
      { d: "M 103 103 L 112 124 L 103 132 L 107 140 L 91 167 Z", f: "#242832" },
      // Amber pocket square / lapel accent
      { d: "M 104 139 L 116 139 L 114 134 L 106 134 Z", f: "#f59e0b" },
      // Jacket buttons & pocket flaps
      { d: "M 88 175 C 88 173.6 89.1 172.5 90.5 172.5 C 91.9 172.5 93 173.6 93 175 C 93 176.4 91.9 177.5 90.5 177.5 C 89.1 177.5 88 176.4 88 175 Z", f: "#0e1015" },
      { d: "M 57 188 L 76 188 L 76 192 L 57 192 Z", f: "#13151b" },
      { d: "M 104 188 L 123 188 L 123 192 L 104 192 Z", f: "#111318" },
      ...rifqiHeadFront(90, 42)
    ]
  },

  // 2. PRESENTING WITH CLIPBOARD & OPEN GESTURE (3/4 VIEW)
  present: {
    headY: 39.0,
    paths: [
      SHADOW_PATH,
      // Gesturing right hand (viewer's left)
      { d: "M 18 206 C 12 208 8 216 12 222 C 15 226 21 224 25 219 L 31 213 Z", f: "#f6aa7e" },
      // Shoes
      { d: "M 52 387 L 75 387 L 77 398 C 77 402 69 403 57 403 C 46 403 40 401 41 397 C 42 393 48 390 52 387 Z", f: "#0e1116" },
      { d: "M 106 387 L 127 387 C 132 390 138 393 138 397 C 138 401 132 403 122 403 C 111 403 105 401 105 397 Z", f: "#0e1116" },
      // Trousers & belt
      { d: "M 55 206 L 90 206 L 80 389 L 52 389 Z", f: "#191c22" },
      { d: "M 90 206 L 124 206 L 127 389 L 102 389 Z", f: "#14171c" },
      { d: "M 55 201 L 124 201 L 124 210 L 55 210 Z", f: "#0e1015" },
      { d: "M 80 201 L 92 201 L 92 210 L 80 210 Z", f: "#94a3b8" },
      // Crisp white shirt sleeves & torso (shirt-and-tie analyst look matching Gemini/DeepSeek present)
      { d: "M 54 114 C 59 106 70 103 82 102 L 104 102 C 118 104 128 111 133 122 L 146 164 C 147 171 142 178 134 179 L 102 182 L 100 168 L 126 165 L 118 138 L 124 202 L 55 202 L 56 146 L 31 214 L 22 207 L 48 122 Z", f: "#eef2f6" },
      // Left sleeve subtle shadow
      { d: "M 96 102 L 104 102 C 118 104 128 111 133 122 L 146 164 C 147 171 142 178 134 179 L 102 182 L 100 168 L 126 165 L 118 138 L 124 202 L 95 202 Z", f: "#dde4ec" },
      // Shirt collar & classic black tie
      { d: "M 77 101 L 87 109 L 79 116 Z", f: "#cbd5e1" },
      { d: "M 101 101 L 90 109 L 99 116 Z", f: "#cbd5e1" },
      { d: "M 85 108 L 92 108 L 91 115 L 86 115 Z", f: "#111318" },
      { d: "M 86 115 L 91 115 L 93 176 L 88.5 186 L 84 176 Z", f: "#111318" },
      // Clipboard held in left hand
      { d: "M 54 134 L 90 144 C 92 145 93 147 92 149 L 81 186 C 80 188 78 189 76 188 L 40 178 C 38 177 37 175 38 173 L 49 136 C 50 134 52 133 54 134 Z", f: "#334155" },
      { d: "M 56 141 L 86 149 L 77 181 L 46 173 Z", f: "#f8fafc" },
      { d: "M 67 134 L 78 137 L 76 143 L 65 140 Z", f: "#94a3b8" },
      { d: "M 57 151 L 78 157", f: "none", s: "#10b981", w: 1.8 },
      { d: "M 54 159 L 74 165", f: "none", s: "#94a3b8", w: 1.4 },
      { d: "M 52 167 L 68 171", f: "none", s: "#94a3b8", w: 1.4 },
      // Hand gripping clipboard
      { d: "M 86 164 C 94 163 102 167 104 173 C 103 178 96 180 88 178 L 83 173 Z", f: "#f6aa7e" },
      ...rifqiHeadFront(88, 42)
    ]
  },

  // 3. ACTION POSE (ARMS CROSSED / CONFIDENT AUDIT POSE)
  action: {
    headY: 39.0,
    paths: [
      SHADOW_PATH,
      // Shoes
      { d: "M 54 386 L 75 386 L 77 398 C 77 402 68 403 58 403 C 48 403 43 401 44 397 C 45 393 50 389 54 386 Z", f: "#0e1116" },
      { d: "M 105 386 L 126 386 C 130 389 135 393 136 397 C 137 401 132 403 122 403 C 112 403 103 402 103 398 Z", f: "#0e1116" },
      // Trousers
      { d: "M 55 212 L 89 212 L 82 388 L 54 388 Z", f: "#191c22" },
      { d: "M 91 212 L 125 212 L 126 388 L 98 388 Z", f: "#14171c" },
      // Suit jacket torso
      { d: "M 50 118 C 54 109 66 105 78 103 L 102 103 C 114 105 126 109 130 118 L 138 174 L 127 224 L 53 224 L 42 174 Z", f: "#1d2028" },
      { d: "M 91 103 L 102 103 C 114 105 126 109 130 118 L 138 174 L 127 224 L 91 224 Z", f: "#161920" },
      // White shirt V & black tie
      { d: "M 77 103 L 103 103 L 90 154 Z", f: "#f8fafc" },
      { d: "M 86.5 108 L 93.5 108 L 92.2 115 L 87.8 115 Z", f: "#101217" },
      { d: "M 87.8 115 L 92.2 115 L 94 148 L 90 155 L 86 148 Z", f: "#101217" },
      { d: "M 77 103 L 68 124 L 77 132 L 73 140 L 89 156 Z", f: "#2a2f3a" },
      { d: "M 103 103 L 112 124 L 103 132 L 107 140 L 91 156 Z", f: "#242832" },
      // Crossed arms & hands
      { d: "M 42 162 L 62 152 L 120 158 C 125 160 126 172 120 176 L 56 178 C 46 178 40 172 42 162 Z", f: "#222630" },
      { d: "M 138 162 L 118 152 L 64 166 C 59 168 60 180 67 182 L 126 180 C 135 180 140 172 138 162 Z", f: "#191c24" },
      { d: "M 116 158 C 122 157 127 161 126 167 C 124 171 118 171 114 168 Z", f: "#f6aa7e" },
      { d: "M 64 170 C 58 169 54 173 56 178 C 59 182 65 181 69 178 Z", f: "#e89a70" },
      ...rifqiHeadFront(90, 42)
    ]
  },

  // 4. SIDE PROFILE (FACING LEFT, MATCHING CAST SIDE PROFILE)
  side: {
    headY: 39.0,
    paths: [
      SHADOW_PATH,
      // Shoe (back heel + front toe facing left)
      { d: "M 73 386 L 104 386 L 107 398 C 107 402 98 403 86 403 C 73 403 60 402 58 398 C 57 394 67 390 73 386 Z", f: "#0e1116" },
      // Trouser side profile
      { d: "M 74 212 L 109 212 L 105 388 L 74 388 Z", f: "#191c22" },
      { d: "M 92 212 L 109 212 L 105 388 L 91 388 Z", f: "#14171c" },
      // Hand in side view
      { d: "M 82 228 L 97 228 L 98 244 C 96 248 89 249 85 246 C 82 243 82 234 82 228 Z", f: "#f6aa7e" },
      // Shirt cuff
      { d: "M 81 224 L 98 224 L 98 229 L 81 229 Z", f: "#f1f5f9" },
      // White shirt collar & tie hint on chest edge
      { d: "M 67 132 L 77 110 L 84 114 L 71 148 Z", f: "#f8fafc" },
      { d: "M 67 132 L 74 120 L 76 138 L 69 148 Z", f: "#101217" },
      // Suit jacket body side profile + arm sleeve
      { d: "M 72 114 C 77 106 89 103 102 105 C 112 108 117 120 116 144 L 113 222 L 70 222 L 69 148 Z", f: "#1d2028" },
      { d: "M 84 122 C 92 120 100 124 102 134 L 100 225 L 80 225 L 79 138 Z", f: "#262a34" },
      // Neck side
      { d: "M 82 84 L 98 86 L 99 106 L 80 104 Z", f: "#e09268" },
      // Side profile face (facing left)
      {
        d: "M 72 60 C 74 47 85 43 96 45 C 105 47 108 56 106 68 C 104 79 97 89 86 90 C 77 90 73 84 72 78 L 67 74 L 72 69 Z",
        f: "#f6aa7e"
      },
      // Side ear
      { d: "M 94 67 C 98 66 101 70 100 75 C 99 79 95 80 93 77 Z", f: "#e3956b" },
      // Side brow & eye & lips
      { d: "M 74 62 Q 78 60.5 82 62", f: "none", s: "#181a20", w: 1.7 },
      { d: "M 76.5 66.5 C 76.5 65.5 77.3 64.7 78.3 64.7 C 79.3 64.7 80.1 65.5 80.1 66.5 C 80.1 67.5 79.3 68.3 78.3 68.3 C 77.3 68.3 76.5 67.5 76.5 66.5 Z", f: "#111318" },
      { d: "M 72 80 Q 76 82 79 80.5", f: "none", s: "#8d4935", w: 1.3 },
      // Side jet-black hair with fringe sweep
      {
        d: "M 70 60 C 68 48 76 39 92 39 C 105 40 112 50 109 67 C 107 75 103 80 99 81 C 100 75 101 69 97 65 C 93 62 88 64 86 58 C 82 54 75 56 70 60 Z",
        f: "#16181e"
      },
      { d: "M 77 45 C 85 42 97 43 103 49 C 95 47 84 46 77 45 Z", f: "#282c36" }
    ]
  },

  // 5. BACK VIEW (FACING AWAY, FOR TURN-AROUND & WHITEBOARD SEATING)
  back: {
    headY: 39.0,
    paths: [
      SHADOW_PATH,
      // Hands at sides
      { d: "M 36 226 C 32 232 32 243 37 246 C 40 247 43 243 44 238 L 46 227 Z", f: "#e89a70" },
      { d: "M 134 227 L 136 238 C 137 243 140 247 143 246 C 148 243 148 232 144 226 Z", f: "#e89a70" },
      // Shoes from behind
      { d: "M 55 386 L 74 386 L 74 399 C 74 402 68 403 61 403 C 54 403 50 401 50 398 Z", f: "#0e1116" },
      { d: "M 106 386 L 125 386 L 130 398 C 130 401 126 403 119 403 C 112 403 106 402 106 399 Z", f: "#0e1116" },
      // Trousers from behind
      { d: "M 53 212 L 88 212 L 81 388 L 54 388 Z", f: "#181b21" },
      { d: "M 92 212 L 127 212 L 126 388 L 99 388 Z", f: "#14171c" },
      { d: "M 86 212 L 94 212 L 91 242 L 89 242 Z", f: "#101216" },
      // Shirt cuffs
      { d: "M 36 222 L 48 224 L 47 228 L 35 226 Z", f: "#e2e8f0" },
      { d: "M 132 224 L 144 222 L 145 226 L 133 228 Z", f: "#e2e8f0" },
      // Suit back panel
      { d: "M 48 118 C 52 109 64 105 78 103 L 102 103 C 116 105 128 109 132 118 L 146 223 L 131 225 L 123 158 L 129 224 L 51 224 L 57 158 L 49 225 L 34 223 Z", f: "#1d2028" },
      // Subtle center back seam & vent
      { d: "M 90 108 L 90 222", f: "none", s: "#101217", w: 1.2 },
      { d: "M 83 180 Q 90 183 97 180", f: "none", s: "#2a2f3a", w: 1.2 },
      // White shirt collar back rim
      { d: "M 78 100 L 102 100 L 102 105 L 78 105 Z", f: "#e2e8f0" },
      // Back neck & ears
      { d: "M 79 84 L 101 84 L 102 102 L 78 102 Z", f: "#e09268" },
      { d: "M 70 67 C 66.5 67 65 70.5 66 75 C 67 78.5 69.5 79.5 72 78.5 Z", f: "#e3956b" },
      { d: "M 110 67 C 113.5 67 115 70.5 114 75 C 113 78.5 110.5 79.5 108 78.5 Z", f: "#e3956b" },
      // Full back of jet-black hair + tapered nape
      {
        d: "M 70 68 C 68 51 74 39 90 39 C 106 39 112 51 110 68 C 108 78 103 87 98 88 L 82 88 C 77 87 72 78 70 68 Z",
        f: "#16181e"
      },
      { d: "M 77 48 C 85 43 96 43 103 48 C 96 46 84 46 77 48 Z", f: "#282c36" }
    ]
  }
};
