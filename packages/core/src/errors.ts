/** Position in a source file: [line, column, file]. Lines and columns start at 1. */
export type Pos = [number, number, string | null];

export class FormaError extends Error {
  msg: string;
  line: number | null;
  col: number | null;
  file: string | null;

  constructor(msg: string, pos?: Pos | null) {
    super(msg);
    this.msg = msg;
    this.line = pos ? pos[0] : null;
    this.col = pos ? pos[1] : null;
    this.file = pos && pos.length > 2 ? pos[2] : null;
  }
}
