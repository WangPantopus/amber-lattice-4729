# The parts list for one building (JSON, metres)
x runs along the front as seen from the street: 0 = middle of the front, negative = viewer's left, positive = viewer's right.
y = up from the ground. z = toward the street: 0 = the main front wall; parts nearer the street have z > 0, the back is negative.

{
 "about": {"kind":"house|townhouse|apartment|farmhouse|trailer|office", "seen":["short facts you could see"], "guessed":["short facts you had to guess"], "sure": 0-100},
 "materials": { "<name>": {"kind":K, "color":"#rrggbb"} , ... at most 20 },
     K = siding (horizontal boards) | boards (vertical board and batten) | shake | stucco | brick | stone | concrete | wood | paint (plain, for trim) | metal | shingle (roof) | tile (clay barrel roof) | seam (standing-seam metal roof) | flat (flat roof membrane) | glass (dark curtain-wall glass)
     Colors are the true paint colors in neutral daylight, not the photo's shadows or tint.
 "blocks": [ {"x":[left,right], "z":[front,back], "y":[bottom,top of wall], "mat":name, "base":{"to":y,"mat":name} (optional lower band),
      "roof": {"type":"gable_front|gable_side|hip|flat|shed|none", "pitch":rise/run, "over":overhang, "mat":name, "trim":name, "fill":name (material of the gable triangle, optional), "parapet":height (flat only)} } ],
     gable_front: the triangle faces the street. gable_side: the ridge runs along the front. shed: slopes down toward the street. Blocks may overlap; use as many as the shape needs (at most 24).
 "windows": [ {"x":[l,r], "y":[bottom,top], "z":wall plane, "side":"front|left|right" (default front; for left/right give "x" as the wall's x plane [x,x] and "along":[z1,z2]), "sashes":number side by side, "grid":[columns,rows] of panes in each sash, "trim":name or null, "shutters":name or null, "arch":true|false, "lit":0..1} ],   sizes are the whole opening
     A repeated row may add "repeat":{"n":count,"dx":step in x,"rows":count,"dy":step in y}.
 "doors": [ {"x":[l,r], "y":[bottom,top], "z":plane, "mat":name, "trim":name, "glass":0..1 (share of the door that is glass)} ],
 "garages": [ {"x":[l,r], "y":[0,top], "z":plane, "mat":name, "trim":name} ],
 "boxes": [ {"x":[l,r],"y":[b,t],"z":[front,back],"mat":name} ],   porch floors, beams, bands, chimneys, slabs, canopies, balconies, brackets
 "posts": [ {"x":,"z":,"y":[b,t],"w":width,"round":true|false,"mat":name} ],
 "rails": [ {"from":[x,z],"to":[x,z],"y":floor height,"h":0.9,"mat":name} ],
 "steps": [ {"x":[l,r],"z":[front,back],"top":height,"mat":name} ],
 "lamps": [ {"x":,"y":,"z":} ],   outside lights by doors and garages, at most 6
 "plants": [ {"kind":"shrub|hedge|tree|bare|fir|palm","x":,"z":,"h":height,"w":width} ],   at most 20; keep trees from hiding the building
 "ground": {"drive":[x left,x right] or null, "walk":[x left,x right] or null, "street":metres from z=0 to the curb (usually 6-12), "cover":"grass|gravel|paving"},
 "view": "left|right"    which side the viewer stands toward
}
