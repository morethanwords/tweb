import {devices} from '@playwright/test';

// LANGSHOTS_DPR=2: sharp pictures, for people to look at
export const deviceScaleFactor = Number(process.env.LANGSHOTS_DPR || 1);

/** The two screens the pictures are of: a phone, and a desktop for what a phone has no place for. */
export const projects = [
  {name: 'desktop', use: {...devices['Desktop Chrome'], viewport: {width: 1280, height: 800}, deviceScaleFactor}},
  {name: 'mobile', use: {...devices['Desktop Chrome'], viewport: {width: 375, height: 812}, deviceScaleFactor}}
];
