# Public refinement boundaries

- Resolve Quick View aggregate specifications through the browser-safe `quick-view-specs` helper, using preserved family identity even before variants arrive, so a lead row never represents a whole family.
- Import the 3D viewer only inside its page's mount effect, because every route's critical module is evaluated by the router on unrelated public pages.
- Keep share images on leaf routes and use their real displayed media; routes without suitable media omit image tags rather than inherit an unrelated root screenshot.