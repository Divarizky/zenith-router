import { THEME_TOKENS_CSS, LAYOUT_TOKENS_CSS } from "../theme.js";
import { LAYOUT_FOUNDATION_CSS } from "./foundations.js";
import { LAYOUT_COMPONENT_CSS } from "./controls.js";
import { LAYOUT_FORM_CSS } from "./forms.js";
import { LAYOUT_PANEL_CSS } from "./panels.js";

export const LAYOUT_CSS = `
    ${THEME_TOKENS_CSS}
    ${LAYOUT_TOKENS_CSS}
    ${LAYOUT_FOUNDATION_CSS}${LAYOUT_COMPONENT_CSS}${LAYOUT_FORM_CSS}${LAYOUT_PANEL_CSS}`;
