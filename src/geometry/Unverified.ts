/**
 * AutoCAD behaviour that could not be checked against its help, in one place so that it is easy to change.
 */

/**
 * Whether an ordinate dimension writes how far a point is without saying on which side of the datum. ezdxf (MIT)
 * measures it so too; what AutoCAD writes on the datum's negative side has not been seen.
 */
export const ORDINATE_IS_ABSOLUTE = true

/** How tall the two lines of a tolerance are, of the dimension's text height (DIMTFAC). */
export const TOLERANCE_TEXT_RATIO = 0.7

/**
 * Whether a style's prefix goes before the differences of a tolerance too. DIMPOST's help says the suffix does, as seen
 * through a search (the page itself could not be opened); it does not say so of the prefix. ezdxf (MIT) puts neither.
 */
export const TOLERANCE_TAKES_PREFIX = false

/** The legs along the axis at each end of a bent ordinate leader, in arrow sizes, as ezdxf draws them. */
export const ORDINATE_JOG = 2
