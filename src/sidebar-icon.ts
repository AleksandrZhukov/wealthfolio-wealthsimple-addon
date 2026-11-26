import type { AddonIconName } from '@wealthfolio/addon-sdk';

const LOGO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -100 500 500"><path d="M393.8 0H500v13.5a89 89 0 0 0-32.5 26.3c-8.1 9.8-22 35.3-29.8 53l-94.5 207h-8.5L258 119.2l-90.4 180.6h-10L57.4 74.8A134 134 0 0 0 31 32.7 83 83 0 0 0 0 13V0h155v13c-10.5 3.1-14 9.6-14.3 19.2 0 5 2.5 11.5 4 16.6L203 189.6l45.6-89.7-20.5-49.3Q218.7 28 209.2 22A75 75 0 0 0 185 13V0h160v13c-18.6 2-23.3 19-19.3 37.2q1.3 7.4 4.5 13.4l49.3 119.7c17.8-40 61.8-120.3 38.5-156.4q-6.7-9.4-24.2-13.9z"/></svg>';

/**
 * Wealthsimple "W" logo as an SVG data URL. The forked host draws it as a
 * single-color mask; a host without that support shows its fallback icon.
 * The published SDK types still allow only host icon names, hence the cast.
 */
export const SIDEBAR_ICON = `data:image/svg+xml,${encodeURIComponent(LOGO_SVG)}` as AddonIconName;
