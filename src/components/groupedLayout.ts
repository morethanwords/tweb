/*
This file is part of Telegram Desktop,
the official desktop application for the Telegram messaging service.
For license and copyright information please follow this link:
https://github.com/telegramdesktop/tdesktop/blob/master/LEGAL
*/

import accumulate from '@helpers/array/accumulate';
import clamp from '@helpers/number/clamp';

type Size = {w: number, h: number};
export type GroupMediaLayout = {
  geometry: {
    x: number,
    y: number,
    width: number,
    height: number
  },
  sides: number
};
type Attempt = {
  lineCounts: number[],
  heights: number[]
};
export const RectPart = {
  None: 0,
  Top: 1,
  Right: 2,
  Bottom: 4,
  Left: 8
};

/**
 * The least of `minWidth` a cell is drawn at, as a part of it. A layout gives the cells of a line their own lengths and
 * the one between them whatever is left, so that one can come out with nothing of its photo to be seen,
 * with no length at all, or with less than none — and a cell of no width the browser draws at the size of
 * its content, over its neighbours. tdesktop and iOS hold a line's outer cells to a minimum and leave the
 * one between them without one; Android gives it a minimum of its own as well (`dp(58)` of its `dp(120)`),
 * which is where the width here comes from. A cell goes shorter than it goes narrow: a wide photo in a
 * narrow column is short because that is its shape, not because the layout left it no room.
 */
const MIN_CELL_WIDTH_PART = 1 / 2;
const MIN_CELL_HEIGHT_PART = 1 / 4;

/**
 * The cells of one line — a row's widths, a column's heights — each at least `min` long, the line itself
 * exactly as long as it was. A cell that falls short takes the minimum, and the cells with length to spare
 * give up what it lacks, in proportion to their own length. Lengths that all fit come back untouched, so a
 * layout that needs none of this keeps every pixel its formula gave it.
 */
function fitLine(lengths: number[], total: number, min: number) {
  // * a minimum that does not fit the line is no minimum: there the cells share the line equally instead
  const fit = Math.min(min, Math.floor(total / lengths.length));
  if(accumulate(lengths, 0) === total && lengths.every((length) => length >= fit)) return lengths;

  const held = lengths.map((length) => length <= fit);
  let rest: number, sum: number;
  for(;;) {
    rest = total - held.reduce((count, isHeld) => count + +isHeld, 0) * fit;
    sum = lengths.reduce((sum, length, index) => held[index] ? sum : sum + length, 0);
    // * a cell whose share of what the held ones leave would itself fall short is held to the minimum too
    const index = lengths.findIndex((length, index) => !held[index] && length * rest < fit * sum);
    if(index === -1) break;
    held[index] = true;
  }

  const fitted = lengths.map((length, index) => held[index] ? fit : Math.floor(length * rest / sum));
  // * the pixels the rounding leaves over go to the longest cell, so the line is exactly as long as it was
  const longest = fitted.reduce((longest, length, index) => length > fitted[longest] ? index : longest, 0);
  fitted[longest] += total - accumulate(fitted, 0);
  return fitted;
}

// https://github.com/telegramdesktop/tdesktop/blob/4669c07dc5335cbf4795bbbe5b0ab7c007b9aee2/Telegram/SourceFiles/ui/grouped_layout.cpp
export class Layouter {
  private count: number;
  private ratios: number[];
  private proportions: string;
  private averageRatio: number;
  private maxSizeRatio: number;
  private maxHeight: number;
  private maxHeightConstraint?: number;

  constructor(
    private sizes: Size[],
    private maxWidth: number,
    private minWidth: number,
    private spacing: number,
    maxHeight?: number
  ) {
    this.maxHeight = maxHeight ?? maxWidth;
    this.maxHeightConstraint = maxHeight;
    this.count = sizes.length;
    this.ratios = Layouter.countRatios(sizes);
    this.proportions = Layouter.countProportions(this.ratios);
    this.averageRatio = accumulate(this.ratios, 1) / this.count; // warn
    this.maxSizeRatio = maxWidth / this.maxHeight;
  }

  private get minCellWidth() {
    return Math.round(this.minWidth * MIN_CELL_WIDTH_PART);
  }

  private get minCellHeight() {
    return Math.round(this.minWidth * MIN_CELL_HEIGHT_PART);
  }

  /**
   * The two columns an album of three or four stands in: the one at the start takes what the column of the
   * others leaves it, and where that is less than a cell's least width — an album too narrow for both —
   * the two share what there is instead of one of them going without. A column that fits is left as it is,
   * to the pixel.
   */
  private fitColumns(wantedStart: number, end: number) {
    const room = this.maxWidth - this.spacing;
    // * what the column at the start is left with, which the fit then raises to the minimum by taking from the
    // * other — from there, and not from the width its photo asked for, so that one pixel of the album's own
    // * width moves the two columns by one pixel and no more
    const start = Math.min(wantedStart, room - end);
    return start >= this.minCellWidth ? [start, end] : fitLine([start, end], room, this.minCellWidth);
  }

  public layout(): GroupMediaLayout[] {
    if(!this.count) return [];
    else if(this.count === 1) return this.layoutOne();

    if(this.count >= 5 || this.ratios.find((r) => r > 2)) {
      return new ComplexLayouter(
        this.ratios,
        this.averageRatio,
        this.maxWidth,
        this.minWidth,
        this.spacing,
        this.maxHeightConstraint
      ).layout();
    }

    if(this.count === 2) return this.layoutTwo();
    else if(this.count === 3) return this.layoutThree();
    return this.layoutFour();
  }

  private layoutTwo(): ReturnType<Layouter['layout']> {
    if((this.proportions === 'ww') &&
      (this.averageRatio > 1.4 * this.maxSizeRatio) &&
      (this.ratios[1] - this.ratios[0] < 0.2)) {
      return this.layoutTwoTopBottom();
    } else if(this.proportions === 'ww' || this.proportions === 'qq') {
      return this.layoutTwoLeftRightEqual();
    }
    return this.layoutTwoLeftRight();
  }

  private layoutThree(): ReturnType<Layouter['layout']> {
    if(this.proportions[0] === 'n') {
      return this.layoutThreeLeftAndOther();
    }
    return this.layoutThreeTopAndOther();
  }

  private layoutFour(): ReturnType<Layouter['layout']> {
    if(this.proportions[0] === 'w') {
      return this.layoutFourTopAndOther();
    }
    return this.layoutFourLeftAndOther();
  }

  private layoutOne(): ReturnType<Layouter['layout']> {
    const width = this.maxWidth;
    const naturalHeight = (this.sizes[0].h * width) / this.sizes[0].w;
    const height = this.maxHeightConstraint === undefined ?
      naturalHeight :
      Math.min(naturalHeight, this.maxHeight);

    return [
      {
        geometry: {x: 0, y: 0, width, height},
        sides: RectPart.Left | RectPart.Top | RectPart.Right | RectPart.Bottom
      }
    ];
  }

  private layoutTwoTopBottom(): ReturnType<Layouter['layout']> {
    const width = this.maxWidth;
    const height = Math.round(Math.min(
      width / this.ratios[0],
      Math.min(
        width / this.ratios[1],
        (this.maxHeight - this.spacing) / 2)));

    return [
      {
        geometry: {x: 0, y: 0, width, height},
        sides: RectPart.Left | RectPart.Top | RectPart.Right
      },
      {
        geometry: {x: 0, y: height + this.spacing, width, height},
        sides: RectPart.Left | RectPart.Bottom | RectPart.Right
      }
    ];
  }

  private layoutTwoLeftRightEqual(): ReturnType<Layouter['layout']> {
    const width = (this.maxWidth - this.spacing) / 2;
    const height = Math.round(Math.min(
      width / this.ratios[0],
      Math.min(width / this.ratios[1], this.maxHeight * 1)));

    return [
      {
        geometry: {x: 0, y: 0, width, height},
        sides: RectPart.Top | RectPart.Left | RectPart.Bottom
      },
      {
        geometry: {x: width + this.spacing, y: 0, width, height},
        sides: RectPart.Top | RectPart.Right | RectPart.Bottom
      }
    ];
  }

  private layoutTwoLeftRight(): ReturnType<Layouter['layout']> {
    const minimalWidth = Math.round(this.minWidth * 1.5);
    const wantedSecondWidth = Math.min(
      Math.round(Math.max(
        0.4 * (this.maxWidth - this.spacing),
        (this.maxWidth - this.spacing) / this.ratios[0] /
          (1 / this.ratios[0] + 1 / this.ratios[1]))),
      this.maxWidth - this.spacing - minimalWidth);
    // * the row of two: the first is held to one and a half of a cell's least width, and in an album narrower
    // * than that the second is left with less than nothing
    const [firstWidth, secondWidth] = fitLine(
      [this.maxWidth - wantedSecondWidth - this.spacing, wantedSecondWidth],
      this.maxWidth - this.spacing,
      this.minCellWidth
    );
    const height = Math.min(
      this.maxHeight,
      Math.round(Math.min(
        firstWidth / this.ratios[0],
        secondWidth / this.ratios[1])));

    return [
      {
        geometry: {x: 0, y: 0, width: firstWidth, height},
        sides: RectPart.Top | RectPart.Left | RectPart.Bottom
      },
      {
        geometry: {x: firstWidth + this.spacing, y: 0, width: secondWidth, height},
        sides: RectPart.Top | RectPart.Right | RectPart.Bottom
      }
    ];
  }

  private layoutThreeLeftAndOther(): ReturnType<Layouter['layout']> {
    const firstHeight = this.maxHeight;
    const wantedThirdHeight = Math.round(Math.min(
      (this.maxHeight - this.spacing) / 2.,
      (this.ratios[1] * (this.maxWidth - this.spacing) /
        (this.ratios[2] + this.ratios[1]))));
    // * the column of two: the lower cell is as tall as the two photos' shapes put it, which for a photo
    // * far wider than the one above leaves it a few pixels of the column
    const [secondHeight, thirdHeight] = fitLine(
      [firstHeight - wantedThirdHeight - this.spacing, wantedThirdHeight],
      firstHeight - this.spacing,
      this.minCellHeight
    );
    const wantedRightWidth = Math.max(
      this.minWidth,
      Math.round(Math.min(
        (this.maxWidth - this.spacing) / 2.,
        Math.min(
          thirdHeight * this.ratios[2],
          secondHeight * this.ratios[1]))));
    // * a photo far taller than it is wide asks for a column of a few pixels: it is drawn as narrow as a cell goes
    const [leftWidth, rightWidth] = this.fitColumns(
      Math.max(this.minCellWidth, Math.round(firstHeight * this.ratios[0])),
      wantedRightWidth
    );

    return [
      {
        geometry: {x: 0, y: 0, width: leftWidth, height: firstHeight},
        sides: RectPart.Top | RectPart.Left | RectPart.Bottom
      },
      {
        geometry: {x: leftWidth + this.spacing, y: 0, width: rightWidth, height: secondHeight},
        sides: RectPart.Top | RectPart.Right
      },
      {
        geometry: {x: leftWidth + this.spacing, y: secondHeight + this.spacing, width: rightWidth, height: thirdHeight},
        sides: RectPart.Bottom | RectPart.Right
      }
    ];
  }

  private layoutThreeTopAndOther(): ReturnType<Layouter['layout']> {
    const firstWidth = this.maxWidth;
    const firstHeight = Math.round(Math.min(
      firstWidth / this.ratios[0],
      (this.maxHeight - this.spacing) * 0.66));
    const secondWidth = (this.maxWidth - this.spacing) / 2;
    const secondHeight = Math.min(
      this.maxHeight - firstHeight - this.spacing,
      Math.round(Math.min(
        secondWidth / this.ratios[1],
        secondWidth / this.ratios[2])));
    const thirdWidth = firstWidth - secondWidth - this.spacing;

    return [
      {
        geometry: {x: 0, y: 0, width: firstWidth, height: firstHeight},
        sides: RectPart.Left | RectPart.Top | RectPart.Right
      },
      {
        geometry: {x: 0, y: firstHeight + this.spacing, width: secondWidth, height: secondHeight},
        sides: RectPart.Bottom | RectPart.Left
      },
      {
        geometry: {x: secondWidth + this.spacing, y: firstHeight + this.spacing, width: thirdWidth, height: secondHeight},
        sides: RectPart.Bottom | RectPart.Right
      }
    ];
  }

  private layoutFourTopAndOther(): ReturnType<Layouter['layout']> {
    const w = this.maxWidth;
    const h0 = Math.round(Math.min(
      w / this.ratios[0],
      (this.maxHeight - this.spacing) * 0.66));
    const h = Math.round(
      (this.maxWidth - 2 * this.spacing) /
        (this.ratios[1] + this.ratios[2] + this.ratios[3]));
    const w0 = Math.max(
      this.minWidth,
      Math.round(Math.min(
        (this.maxWidth - 2 * this.spacing) * 0.4,
        h * this.ratios[1])));
    const w2 = Math.round(Math.max(
      Math.max(
        this.minWidth * 1.,
        (this.maxWidth - 2 * this.spacing) * 0.33),
      h * this.ratios[3]));
    // * the row of three: the one in the middle takes what the outer two leave, down to nothing at all
    const [width0, width1, width2] = fitLine(
      [w0, w - w0 - w2 - 2 * this.spacing, w2],
      w - 2 * this.spacing,
      this.minCellWidth
    );
    const h1 = Math.min(
      this.maxHeight - h0 - this.spacing,
      h);

    return [
      {
        geometry: {x: 0, y: 0, width: w, height: h0},
        sides: RectPart.Left | RectPart.Top | RectPart.Right
      },
      {
        geometry: {x: 0, y: h0 + this.spacing, width: width0, height: h1},
        sides: RectPart.Bottom | RectPart.Left
      },
      {
        geometry: {x: width0 + this.spacing, y: h0 + this.spacing, width: width1, height: h1},
        sides: RectPart.Bottom
      },
      {
        geometry: {x: width0 + this.spacing + width1 + this.spacing, y: h0 + this.spacing, width: width2, height: h1},
        sides: RectPart.Right | RectPart.Bottom
      }
    ];
  }

  private layoutFourLeftAndOther(): ReturnType<Layouter['layout']> {
    const h = this.maxHeight;
    // * a photo far taller than it is wide asks for a column of a few pixels: it is drawn as narrow as a cell goes
    const wantedW0 = Math.max(this.minCellWidth, Math.round(Math.min(
      h * this.ratios[0],
      (this.maxWidth - this.spacing) * 0.6)));

    const w = Math.round(
      (this.maxHeight - 2 * this.spacing) /
        (1. / this.ratios[1] + 1. / this.ratios[2] + 1. / this.ratios[3])
    );
    const h0 = Math.round(w / this.ratios[1]);
    const h1 = Math.round(w / this.ratios[2]);
    // * the column of three: the last takes what the two above leave, which the rounding of a narrow
    // * column turns into nothing — one pixel of such a column stands for a hundred of a tall photo's height
    const [height0, height1, height2] = fitLine(
      [h0, h1, h - h0 - h1 - 2 * this.spacing],
      h - 2 * this.spacing,
      this.minCellHeight
    );
    const [w0, w1] = this.fitColumns(wantedW0, Math.max(
      this.minWidth,
      Math.min(this.maxWidth - wantedW0 - this.spacing, w)));

    return [
      {
        geometry: {x: 0, y: 0, width: w0, height: h},
        sides: RectPart.Top | RectPart.Left | RectPart.Bottom
      },
      {
        geometry: {x: w0 + this.spacing, y: 0, width: w1, height: height0},
        sides: RectPart.Top | RectPart.Right
      },
      {
        geometry: {x: w0 + this.spacing, y: height0 + this.spacing, width: w1, height: height1},
        sides: RectPart.Right
      },
      {
        geometry: {x: w0 + this.spacing, y: height0 + height1 + 2 * this.spacing, width: w1, height: height2},
        sides: RectPart.Bottom | RectPart.Right
      }
    ];
  }

  private static countRatios(sizes: Size[]) {
    return sizes.map((size) => size.w / size.h);
  }

  private static countProportions(ratios: number[]) {
    return ratios.map((ratio) => (ratio > 1.2) ? 'w' : (ratio < 0.8) ? 'n' : 'q').join('');
  }
}

class ComplexLayouter {
  private ratios: number[];
  private count: number;
  private maxHeight: number;
  private constrainHeight: boolean;

  constructor(
    ratios: number[],
    private averageRatio: number,
    private maxWidth: number,
    private minWidth: number,
    private spacing: number,
    maxHeight?: number
  ) {
    this.ratios = ComplexLayouter.cropRatios(ratios, averageRatio);
    this.count = ratios.length;
    this.maxHeight = maxHeight ?? maxWidth * 4 / 3;
    this.constrainHeight = maxHeight !== undefined;
  }

  private static cropRatios(ratios: number[], averageRatio: number) {
    const kMaxRatio = 2.75;
    const kMinRatio = 0.6667;
    return ratios.map((ratio) => {
      return averageRatio > 1.1 ?
        clamp(ratio, 1., kMaxRatio) :
        clamp(ratio, kMinRatio, 1.);
    });
  }

  public layout(): GroupMediaLayout[] {
    const result = new Array<GroupMediaLayout>(this.count);

    const attempts: Attempt[] = [];
    const multiHeight = (offset: number, count: number) => {
      const ratios = this.ratios.slice(offset, offset + count); // warn
      const sum = accumulate(ratios, 0);
      return (this.maxWidth - (count - 1) * this.spacing) / sum;
    };
    const pushAttempt = (lineCounts: number[]) => {
      const heights: number[] = [];
      let offset = 0;
      for(const count of lineCounts) {
        heights.push(multiHeight(offset, count));
        offset += count;
      }
      attempts.push({lineCounts, heights}); // warn
    };

    for(let first = 1; first !== this.count; ++first) {
      const second = this.count - first;
      if(first > 3 || second > 3) {
        continue;
      }
      pushAttempt([first, second]);
    }
    for(let first = 1; first !== this.count - 1; ++first) {
      for(let second = 1; second !== this.count - first; ++second) {
        const third = this.count - first - second;
        if((first > 3) ||
          (second > ((this.averageRatio < 0.85) ? 4 : 3)) ||
          (third > 3)) {
          continue;
        }
        pushAttempt([first, second, third]);
      }
    }
    for(let first = 1; first !== this.count - 1; ++first) {
      for(let second = 1; second !== this.count - first; ++second) {
        for(let third = 1; third !== this.count - first - second; ++third) {
          const fourth = this.count - first - second - third;
          if(first > 3 || second > 3 || third > 3 || fourth > 3) {
            continue;
          }
          pushAttempt([first, second, third, fourth]);
        }
      }
    }

    let optimalAttempt: Attempt = null;
    let optimalDiff = 0;
    for(const attempt of attempts) {
      const {heights, lineCounts: counts} = attempt;
      const lineCount = counts.length;
      const totalHeight = accumulate(heights, 0) +
        this.spacing * (lineCount - 1);
      const minLineHeight = Math.min(...heights);
      const bad1 = (minLineHeight < this.minWidth) ? 1.5 : 1;
      const bad2 = (() => {
        for(let line = 1; line !== lineCount; ++line) {
          if(counts[line - 1] > counts[line]) {
            return 1.5;
          }
        }
        return 1.;
      })();
      const diff = Math.abs(totalHeight - this.maxHeight) * bad1 * bad2;
      if(!optimalAttempt || diff < optimalDiff) {
        optimalAttempt = attempt;
        optimalDiff = diff;
      }
    }

    const optimalCounts = optimalAttempt.lineCounts;
    const optimalHeights = optimalAttempt.heights;
    const rowCount = optimalCounts.length;
    const naturalHeight = accumulate(optimalHeights, 0) +
      this.spacing * (rowCount - 1);
    const heightScale = this.constrainHeight && naturalHeight > this.maxHeight ?
      Math.max(0, this.maxHeight - this.spacing * (rowCount - 1)) /
        accumulate(optimalHeights, 0) :
      1;
    let accumulatedScaledHeight = 0;
    const scaledHeights = optimalHeights.map((height, row) => {
      let scaledHeight: number;
      if(heightScale === 1) {
        scaledHeight = Math.round(height);
      } else if(row !== rowCount - 1) {
        scaledHeight = Math.floor(height * heightScale);
      } else {
        scaledHeight = Math.max(
          0,
          this.maxHeight -
            this.spacing * (rowCount - 1) -
            accumulatedScaledHeight
        );
      }
      accumulatedScaledHeight += scaledHeight;
      return scaledHeight;
    });

    let index = 0;
    let y = 0;
    for(let row = 0; row !== rowCount; ++row) {
      const colCount = optimalCounts[row];
      const lineHeight = optimalHeights[row];
      const height = scaledHeights[row];

      let x = 0;
      for(let col = 0; col !== colCount; ++col) {
        const sides = RectPart.None |
          (row === 0 ? RectPart.Top : RectPart.None) |
          (row === rowCount - 1 ? RectPart.Bottom : RectPart.None) |
          (col === 0 ? RectPart.Left : RectPart.None) |
          (col === colCount - 1 ? RectPart.Right : RectPart.None);

        const ratio = this.ratios[index];
        const width = (col === colCount - 1) ?
          (this.maxWidth - x) :
          Math.round(ratio * lineHeight);
        result[index] = {
          geometry: {x, y, width, height},
          sides
        };

        x += width + this.spacing;
        ++index;
      }
      y += height + this.spacing;
    }

    return result;
  }
}
