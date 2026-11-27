#!/usr/bin/env python3
"""
Forma — a small Swift-style language for 3D models.

Everything is written from scratch in pure Python (no dependencies):
  lexer -> parser -> interpreter -> BSP-based CSG kernel -> STL.
matplotlib is used only for the optional --preview image.

Usage:
  python3 forma.py model.forma                  # writes model.stl
  python3 forma.py model.forma -o out.stl --preview out.png
  python3 forma.py model.forma -D height=120mm --json
"""
import sys, math, json, struct, argparse, difflib, time, os, re, zipfile
import xml.etree.ElementTree as ET

# =============================================================================
# Errors
# =============================================================================

class FormaError(Exception):
    def __init__(self, msg, pos=None):
        super().__init__(msg)
        self.msg = msg
        self.line, self.col = pos[:2] if pos else (None, None)
        self.file = pos[2] if pos and len(pos) > 2 else None


# =============================================================================
# Lexer
# =============================================================================

KEYWORDS = {'let', 'param', 'component', 'func', 'return', 'import', 'export', 'for', 'in', 'if', 'else', 'true', 'false'}
UNITS = {'mm': (1.0, 'len'), 'cm': (10.0, 'len'), 'm': (1000.0, 'len'),
         'deg': (1.0, 'angle'), 'rad': (180.0 / math.pi, 'angle')}
OPS3 = ('..<', '...')
OPS2 = ('<=', '>=', '==', '!=', '&&', '||', '->')
OPS1 = set('(){}[],:.=+-*/%^<>!?;')


class Tok:
    __slots__ = ('kind', 'val', 'pos', 'nl')

    def __init__(self, kind, val, pos, nl):
        self.kind, self.val, self.pos, self.nl = kind, val, pos, nl

    def desc(self):
        if self.kind == 'eof':
            return 'end of file'
        if self.kind == 'str':
            return 'text "%s"' % self.val
        if self.kind == 'num':
            return "number '%s'" % self.val[2]
        return "'%s'" % self.val


def lex(src, file=None):
    toks = []
    i, n, line, col, nl = 0, len(src), 1, 1, True
    while i < n:
        c = src[i]
        if c == '\n':
            i += 1; line += 1; col = 1; nl = True
            continue
        if c in ' \t\r':
            i += 1; col += 1
            continue
        if src.startswith('//', i):
            while i < n and src[i] != '\n':
                i += 1
            continue
        if src.startswith('/*', i):
            end = src.find('*/', i + 2)
            if end < 0:
                raise FormaError('comment started with /* is never closed with */', (line, col, file))
            chunk = src[i:end + 2]
            if '\n' in chunk:
                line += chunk.count('\n'); col = len(chunk) - chunk.rfind('\n'); nl = True
            else:
                col += len(chunk)
            i = end + 2
            continue
        pos = (line, col, file)
        start = i
        if c.isdigit():
            while i < n and src[i].isdigit():
                i += 1
            if i + 1 < n and src[i] == '.' and src[i + 1].isdigit():
                i += 1
                while i < n and src[i].isdigit():
                    i += 1
            numtext = src[start:i]
            j = i
            while j < n and (src[j].isalpha() or src[j] == '_'):
                j += 1
            unit = src[i:j]
            if unit and unit not in UNITS:
                raise FormaError("unknown unit '%s' after %s; use mm, cm, m, deg or rad" % (unit, numtext), pos)
            scale, dim = UNITS[unit] if unit else (1.0, None)
            i = j
            toks.append(Tok('num', (float(numtext) * scale, dim, src[start:i]), pos, nl))
        elif c == '"':
            i += 1
            buf = []
            while True:
                if i >= n or src[i] == '\n':
                    raise FormaError('text started with " is never closed', pos)
                if src[i] == '\\' and i + 1 < n:
                    buf.append({'n': '\n', 't': '\t'}.get(src[i + 1], src[i + 1])); i += 2
                    continue
                if src[i] == '"':
                    i += 1
                    break
                buf.append(src[i]); i += 1
            toks.append(Tok('str', ''.join(buf), pos, nl))
        elif c.isalpha() or c == '_':
            while i < n and (src[i].isalnum() or src[i] == '_'):
                i += 1
            word = src[start:i]
            toks.append(Tok('kw' if word in KEYWORDS else 'id', word, pos, nl))
        else:
            op = None
            for cand in OPS3 + OPS2:
                if src.startswith(cand, i):
                    op = cand
                    break
            if op is None:
                if c not in OPS1:
                    raise FormaError("unexpected character '%s'" % c, pos)
                op = c
            i += len(op)
            toks.append(Tok('op', op, pos, nl))
        col += i - start
        nl = False
    toks.append(Tok('eof', None, (line, col, file), True))
    return toks


# =============================================================================
# Parser  (AST nodes are tuples: (kind, pos, ...))
# =============================================================================

class Parser:
    def __init__(self, toks):
        self.t, self.i = toks, 0

    def peek(self, k=0):
        return self.t[min(self.i + k, len(self.t) - 1)]

    def next(self):
        tok = self.t[self.i]
        if tok.kind != 'eof':
            self.i += 1
        return tok

    def is_op(self, v, k=0):
        tok = self.peek(k)
        return tok.kind == 'op' and tok.val == v

    def is_kw(self, v, k=0):
        tok = self.peek(k)
        return tok.kind == 'kw' and tok.val == v

    def expect_op(self, v, context=''):
        tok = self.peek()
        if not (tok.kind == 'op' and tok.val == v):
            raise FormaError("expected '%s'%s, found %s" % (v, context, tok.desc()), tok.pos)
        return self.next()

    def expect_id(self, what='a name'):
        tok = self.peek()
        if tok.kind != 'id':
            raise FormaError('expected %s, found %s' % (what, tok.desc()), tok.pos)
        return self.next()

    # ---- statements -------------------------------------------------------

    def program(self):
        stmts = self.stmt_list(top=True)
        return stmts

    def stmt_list(self, top=False, opened=None):
        stmts = []
        while True:
            while self.is_op(';'):
                self.next()
            tok = self.peek()
            if tok.kind == 'eof':
                if not top:
                    raise FormaError("this '{' is never closed — add a matching '}'", opened or tok.pos)
                return stmts
            if not top and self.is_op('}'):
                return stmts
            stmts.append(self.stmt())
            after = self.peek()
            if not (after.nl or after.kind == 'eof' or (after.kind == 'op' and after.val in ('}', ';'))):
                if after.kind == 'op' and after.val == '=':
                    raise FormaError("use 'let name = value' to define a value", after.pos)
                raise FormaError('expected a new line before %s' % after.desc(), after.pos)

    def block(self, what):
        opened = self.expect_op('{', ' to start ' + what).pos
        body = self.stmt_list(opened=opened)
        self.expect_op('}', ' to close ' + what)
        return body

    def stmt(self):
        tok = self.peek()
        if tok.kind == 'kw':
            kw = tok.val
            if kw in ('let', 'param'):
                self.next()
                name = self.expect_id('a name after %s' % kw).val
                self.expect_op('=', " after '%s %s'" % (kw, name))
                return (kw, tok.pos, name, self.expr())
            if kw == 'component':
                self.next()
                name = self.expect_id('a component name').val
                params = self.param_list('component')
                body = self.block("component '%s'" % name)
                return ('component', tok.pos, name, params, body)
            if kw == 'func':
                self.next()
                name = self.expect_id('a function name').val
                params = self.param_list('function')
                if self.is_op('->'):
                    self.next()
                    self.type_ann("a result type after '->' (for example Length)")
                body = self.block("function '%s'" % name)
                return ('func', tok.pos, name, params, body)
            if kw == 'return':
                self.next()
                return ('return', tok.pos, self.expr())
            if kw == 'import':
                self.next()
                path = self.peek()
                if path.kind != 'str':
                    raise FormaError('import needs a file name in quotes, like import "parts/bolts.forma"', path.pos)
                self.next()
                alias = None
                if self.peek().kind == 'id' and self.peek().val == 'as':
                    self.next()
                    alias = self.expect_id("a name after 'as'").val
                return ('import', tok.pos, path.val, alias)
            if kw == 'export':
                self.next()
                return ('export', tok.pos, self.expr())
            if kw == 'for':
                self.next()
                var = self.expect_id('a loop variable').val
                if not self.is_kw('in'):
                    raise FormaError("expected 'in' after 'for %s'" % var, self.peek().pos)
                self.next()
                it = self.expr(no_trailing=True)
                return ('for', tok.pos, var, it, self.block('the loop body'))
            if kw == 'if':
                return self.if_stmt()
        return ('expr', tok.pos, self.expr())

    def if_stmt(self):
        tok = self.next()
        cond = self.expr(no_trailing=True)
        body = self.block("the 'if' body")
        other = None
        if self.is_kw('else'):
            self.next()
            other = [self.if_stmt()] if self.is_kw('if') else self.block("the 'else' body")
        return ('if', tok.pos, cond, body, other)

    def type_ann(self, what):
        if self.is_op('['):  # Swift array type: [Length]
            self.next()
            self.type_ann(what)
            self.expect_op(']', ' to close the array type')
        else:
            self.expect_id(what)

    def param_list(self, what):
        self.expect_op('(', ' after the %s name' % what)
        params = []
        while not self.is_op(')'):
            name = self.expect_id('a parameter name').val
            if self.is_op(':'):
                self.next()
                self.type_ann('a type name (for example Length)')
            default = None
            if self.is_op('='):
                self.next()
                default = self.expr()
            params.append((name, default))
            if not self.is_op(','):
                break
            self.next()
        self.expect_op(')', ' to close the parameter list')
        return params

    # ---- expressions ------------------------------------------------------

    def expr(self, no_trailing=False):
        cond = self.or_expr(no_trailing)
        if self.is_op('?'):
            p = self.next().pos
            a = self.expr(no_trailing)
            self.expect_op(':', " in 'condition ? value : otherValue'")
            b = self.expr(no_trailing)
            return ('ternary', p, cond, a, b)
        return cond

    def or_expr(self, nt):
        e = self.and_expr(nt)
        while self.is_op('||'):
            p = self.next().pos
            e = ('bin', p, '||', e, self.and_expr(nt))
        return e

    def and_expr(self, nt):
        e = self.cmp_expr(nt)
        while self.is_op('&&'):
            p = self.next().pos
            e = ('bin', p, '&&', e, self.cmp_expr(nt))
        return e

    def cmp_expr(self, nt):
        e = self.range_expr(nt)
        tok = self.peek()
        if tok.kind == 'op' and tok.val in ('<', '<=', '>', '>=', '==', '!='):
            self.next()
            e = ('bin', tok.pos, tok.val, e, self.range_expr(nt))
        return e

    def range_expr(self, nt):
        e = self.add_expr(nt)
        tok = self.peek()
        if tok.kind == 'op' and tok.val in ('..<', '...'):
            self.next()
            e = ('range', tok.pos, e, self.add_expr(nt), tok.val == '...')
        return e

    def add_expr(self, nt):
        e = self.mul_expr(nt)
        while True:
            tok = self.peek()
            if tok.kind == 'op' and tok.val in ('+', '-'):
                self.next()
                e = ('bin', tok.pos, tok.val, e, self.mul_expr(nt))
            else:
                return e

    def mul_expr(self, nt):
        e = self.unary(nt)
        while True:
            tok = self.peek()
            if tok.kind == 'op' and tok.val in ('*', '/', '%'):
                self.next()
                e = ('bin', tok.pos, tok.val, e, self.unary(nt))
            else:
                return e

    def unary(self, nt):
        tok = self.peek()
        if tok.kind == 'op' and tok.val == '-':
            self.next()
            return ('neg', tok.pos, self.unary(nt))
        if tok.kind == 'op' and tok.val == '!':
            self.next()
            return ('not', tok.pos, self.unary(nt))
        base = self.postfix(nt)
        if self.is_op('^'):
            p = self.next().pos
            return ('bin', p, '^', base, self.unary(nt))
        return base

    def postfix(self, nt):
        e = self.primary()
        while True:
            tok = self.peek()
            if tok.kind == 'op' and tok.val == '.':
                self.next()
                ntok = self.expect_id("a name after '.'")
                e = ('member', ntok.pos, e, ntok.val)
            elif tok.kind == 'op' and tok.val == '[' and not tok.nl:
                self.next()
                idx = self.expr()
                self.expect_op(']', ' to close the index')
                e = ('index', e[1], e, idx)
            elif tok.kind == 'op' and tok.val == '(' and not tok.nl:
                args = self.args()
                closure = None
                if self.is_op('{') and not self.peek().nl and not nt:
                    closure = self.closure()
                e = ('call', e[1], e, args, closure)
            elif tok.kind == 'op' and tok.val == '{' and not tok.nl and not nt and e[0] in ('name', 'member'):
                e = ('call', e[1], e, [], self.closure())
            else:
                return e

    def args(self):
        self.expect_op('(')
        args = []
        while not self.is_op(')'):
            label = None
            p = self.peek().pos
            if self.peek().kind == 'id' and self.is_op(':', 1):
                label = self.next().val
                self.next()
            args.append((label, self.expr(), p))
            if not self.is_op(','):
                break
            self.next()
        self.expect_op(')', ' to close the argument list')
        return args

    def closure(self):
        start = self.expect_op('{')
        params = []
        k = 0
        while self.peek(k).kind == 'id' and (self.is_op(',', k + 1) or self.is_kw('in', k + 1)):
            if self.is_kw('in', k + 1):
                params = [self.peek(j).val for j in range(0, k + 1, 2)]
                self.i += k + 2
                break
            k += 2
        body = self.stmt_list(opened=start.pos)
        self.expect_op('}', ' to close the block')
        return ('closure', start.pos, params, body)

    def primary(self):
        tok = self.next()
        k = tok.kind
        if k == 'num':
            return ('num', tok.pos, tok.val[0], tok.val[1])
        if k == 'str':
            return ('str', tok.pos, tok.val)
        if k == 'kw' and tok.val in ('true', 'false'):
            return ('bool', tok.pos, tok.val == 'true')
        if k == 'id':
            return ('name', tok.pos, tok.val)
        if k == 'op':
            if tok.val == '(':
                e = self.expr()
                self.expect_op(')')
                return e
            if tok.val == '[':
                items = []
                while not self.is_op(']'):
                    items.append(self.expr())
                    if not self.is_op(','):
                        break
                    self.next()
                self.expect_op(']', ' to close the list')
                return ('list', tok.pos, items)
            if tok.val == '.':
                name = self.expect_id("a name after '.'").val
                return ('enum', tok.pos, name)
        raise FormaError('unexpected %s' % tok.desc(), tok.pos)


# =============================================================================
# CSG kernel (BSP trees, after the classic csg.js algorithm)
# =============================================================================

EPS = 1e-5
COPLANAR, FRONT, BACK, SPANNING = 0, 1, 2, 3


def newell(v):
    nx = ny = nz = 0.0
    L = len(v)
    for i in range(L):
        x1, y1, z1 = v[i]
        x2, y2, z2 = v[(i + 1) % L]
        nx += (y1 - y2) * (z1 + z2)
        ny += (z1 - z2) * (x1 + x2)
        nz += (x1 - x2) * (y1 + y2)
    ln = math.sqrt(nx * nx + ny * ny + nz * nz)
    if ln < 1e-12:
        return None, 0.0
    n = (nx / ln, ny / ln, nz / ln)
    cx = sum(p[0] for p in v) / L
    cy = sum(p[1] for p in v) / L
    cz = sum(p[2] for p in v) / L
    return n, n[0] * cx + n[1] * cy + n[2] * cz


class Poly:
    __slots__ = ('v', 'n', 'w', 'c')

    def __init__(self, v, c=None, n=None, w=0.0):
        self.v, self.c = v, c
        if n is None:
            n, w = newell(v)
        self.n, self.w = n, w

    def flipped(self):
        n = self.n
        return Poly(self.v[::-1], self.c, (-n[0], -n[1], -n[2]), -self.w)


def make_poly(v, c=None):
    clean = []
    for p in v:
        if not clean or max(abs(p[0] - clean[-1][0]), abs(p[1] - clean[-1][1]), abs(p[2] - clean[-1][2])) > 1e-9:
            clean.append(p)
    while len(clean) > 1 and max(abs(a - b) for a, b in zip(clean[0], clean[-1])) <= 1e-9:
        clean.pop()
    if len(clean) < 3:
        return None
    p = Poly(clean, c)
    return p if p.n is not None else None


def split(n, w, p, cf, cb, f, b):
    nx, ny, nz = n
    types = []
    ptype = 0
    for (x, y, z) in p.v:
        t = nx * x + ny * y + nz * z - w
        ty = BACK if t < -EPS else (FRONT if t > EPS else COPLANAR)
        ptype |= ty
        types.append(ty)
    if ptype == COPLANAR:
        (cf if nx * p.n[0] + ny * p.n[1] + nz * p.n[2] > 0 else cb).append(p)
    elif ptype == FRONT:
        f.append(p)
    elif ptype == BACK:
        b.append(p)
    else:
        fv, bv = [], []
        vs = p.v
        L = len(vs)
        for i in range(L):
            j = (i + 1) % L
            ti, tj = types[i], types[j]
            vi, vj = vs[i], vs[j]
            if ti != BACK:
                fv.append(vi)
            if ti != FRONT:
                bv.append(vi)
            if (ti | tj) == SPANNING:
                di = nx * vi[0] + ny * vi[1] + nz * vi[2]
                dj = nx * vj[0] + ny * vj[1] + nz * vj[2]
                t = (w - di) / (dj - di)
                m = (vi[0] + (vj[0] - vi[0]) * t, vi[1] + (vj[1] - vi[1]) * t, vi[2] + (vj[2] - vi[2]) * t)
                fv.append(m)
                bv.append(m)
        if len(fv) >= 3:
            f.append(Poly(fv, p.c, p.n, p.w))
        if len(bv) >= 3:
            b.append(Poly(bv, p.c, p.n, p.w))


class Node:
    __slots__ = ('n', 'w', 'front', 'back', 'polys')

    def __init__(self, polys=None):
        self.n, self.w, self.front, self.back, self.polys = None, 0.0, None, None, []
        if polys:
            self.build(polys)

    def nodes(self):
        out, stack = [], [self]
        while stack:
            nd = stack.pop()
            out.append(nd)
            if nd.front:
                stack.append(nd.front)
            if nd.back:
                stack.append(nd.back)
        return out

    def build(self, polys):
        stack = [(self, polys)]
        while stack:
            nd, ps = stack.pop()
            if not ps:
                continue
            if nd.n is None:
                nd.n, nd.w = ps[0].n, ps[0].w
            f, b = [], []
            for p in ps:
                split(nd.n, nd.w, p, nd.polys, nd.polys, f, b)
            if f:
                if nd.front is None:
                    nd.front = Node()
                stack.append((nd.front, f))
            if b:
                if nd.back is None:
                    nd.back = Node()
                stack.append((nd.back, b))

    def clip_polygons(self, polys):
        if self.n is None:
            return list(polys)
        out, stack = [], [(self, polys)]
        while stack:
            nd, ps = stack.pop()
            if nd.n is None:
                out.extend(ps)
                continue
            f, b = [], []
            for p in ps:
                split(nd.n, nd.w, p, f, b, f, b)
            if f:
                if nd.front:
                    stack.append((nd.front, f))
                else:
                    out.extend(f)
            if b and nd.back:
                stack.append((nd.back, b))
        return out

    def clip_to(self, bsp):
        for nd in self.nodes():
            nd.polys = bsp.clip_polygons(nd.polys)

    def invert(self):
        for nd in self.nodes():
            nd.polys = [p.flipped() for p in nd.polys]
            if nd.n is not None:
                nd.n = (-nd.n[0], -nd.n[1], -nd.n[2])
                nd.w = -nd.w
            nd.front, nd.back = nd.back, nd.front

    def all_polys(self):
        out = []
        for nd in self.nodes():
            out.extend(nd.polys)
        return out


def bbox_of(polys):
    xs = [p[0] for q in polys for p in q.v]
    ys = [p[1] for q in polys for p in q.v]
    zs = [p[2] for q in polys for p in q.v]
    if not xs:
        return None
    return (min(xs), min(ys), min(zs)), (max(xs), max(ys), max(zs))


def boxes_overlap(a, b):
    if a is None or b is None:
        return False
    return all(a[0][k] <= b[1][k] + 1e-6 and b[0][k] <= a[1][k] + 1e-6 for k in range(3))


def csg_union(sets):
    """n-way union: every piece is clipped only against pieces it touches."""
    sets = [s for s in sets if s]
    if not sets:
        return []
    if len(sets) == 1:
        return list(sets[0])
    boxes = [bbox_of(s) for s in sets]
    bsps = [None] * len(sets)
    out = []
    for k, s in enumerate(sets):
        ps = s
        for i in range(len(sets)):
            if i == k or not boxes_overlap(boxes[i], boxes[k]):
                continue
            if bsps[i] is None:
                bsps[i] = Node(list(sets[i]))
            bsp = bsps[i]
            ps = bsp.clip_polygons(ps)
            if i < k:  # drop faces that are coplanar with an earlier piece (avoids duplicates)
                ps = [p.flipped() for p in bsp.clip_polygons([p.flipped() for p in ps])]
            if not ps:
                break
        out.extend(ps)
    return out


def csg_subtract(A, B):
    if not A or not B or not boxes_overlap(bbox_of(A), bbox_of(B)):
        return list(A)
    a, b = Node(list(A)), Node(list(B))
    a.invert(); a.clip_to(b); b.clip_to(a); b.invert(); b.clip_to(a); b.invert()
    a.build(b.all_polys()); a.invert()
    return a.all_polys()


def csg_intersect(A, B):
    if not A or not B or not boxes_overlap(bbox_of(A), bbox_of(B)):
        return []
    a, b = Node(list(A)), Node(list(B))
    a.invert(); b.clip_to(a); b.invert(); a.clip_to(b); b.clip_to(a)
    a.build(b.all_polys()); a.invert()
    return a.all_polys()


# ---- primitives -------------------------------------------------------------

QUALITY = {'draft': (3.0, 8, 24), 'normal': (1.5, 12, 40), 'fine': (0.6, 16, 96)}
quality = QUALITY['normal']
QUALITY_NAME = ['normal']


def segments_for(r, override=None):
    if override is not None:
        return max(3, int(override))
    fs, lo, hi = quality
    s = int(math.ceil(2 * math.pi * r / fs))
    s = max(lo, min(hi, s))
    return s + (s % 2)


def prim_sphere(r, seg):
    rings = max(seg // 2, 2)
    def pt(i, j):
        phi = math.pi * i / rings
        th = 2 * math.pi * j / seg
        return (r * math.sin(phi) * math.cos(th), r * math.sin(phi) * math.sin(th), r * math.cos(phi))
    out = []
    for i in range(rings):
        for j in range(seg):
            p = make_poly([pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1)])
            if p:
                out.append(p)
    return out


def prim_cone(r1, r2, h, seg, z0=0.0):
    def ring(r, z):
        return [(r * math.cos(2 * math.pi * j / seg), r * math.sin(2 * math.pi * j / seg), z) for j in range(seg)]
    bot, top = ring(r1, z0), ring(r2, z0 + h)
    out = []
    if r1 > EPS:
        out.append(make_poly(bot[::-1]))
    if r2 > EPS:
        out.append(make_poly(top))
    for j in range(seg):
        k = (j + 1) % seg
        out.append(make_poly([bot[j], bot[k], top[k], top[j]]))
    return [p for p in out if p]


def prim_box(sx, sy, sz, z0):
    cx, cy, cz = 0.0, 0.0, z0 + sz / 2
    faces = [[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]]
    def corner(i):
        return (cx + sx / 2 * (1 if i & 1 else -1), cy + sy / 2 * (1 if i & 2 else -1), cz + sz / 2 * (1 if i & 4 else -1))
    return [make_poly([corner(i) for i in f]) for f in faces]


def prim_torus(R, t, seg, tseg):
    def pt(i, j):
        th = 2 * math.pi * i / seg
        ph = 2 * math.pi * j / tseg
        rr = R + t * math.cos(ph)
        return (rr * math.cos(th), rr * math.sin(th), t * math.sin(ph))
    out = []
    for i in range(seg):
        for j in range(tseg):
            p = make_poly([pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1)])
            if p:
                out.append(p)
    return out


# =============================================================================
# Runtime values
# =============================================================================

DIM_EXP = {None: 0, 'len': 1, 'area': 2, 'vol': 3}
EXP_DIM = {0: None, 1: 'len', 2: 'area', 3: 'vol'}
SUFFIX = {'len': 'mm', 'area': 'mm²', 'vol': 'mm³', 'angle': 'deg', None: ''}


class Q:
    """A number with a dimension: None (plain), 'len' (mm), 'area' (mm²), 'vol' (mm³) or 'angle' (deg)."""
    __slots__ = ('v', 'dim')

    def __init__(self, v, dim=None):
        self.v, self.dim = float(v), dim

    def __repr__(self):
        s = ('%.4f' % self.v).rstrip('0').rstrip('.')
        if s in ('-0', ''):
            s = '0'
        return s + SUFFIX[self.dim]


class Enum:
    __slots__ = ('name',)

    def __init__(self, name):
        self.name = name

    def __repr__(self):
        return '.' + self.name


class Closure:
    def __init__(self, params, body, env, pos):
        self.params, self.body, self.env, self.pos = params, body, env, pos


class Component:
    def __init__(self, name, params, body, env, pos):
        self.name, self.params, self.body, self.env, self.pos = name, params, body, env, pos


class Function(Component):
    pass


class ReturnSignal(Exception):
    def __init__(self, value):
        self.value = value


class Module:
    def __init__(self, name, env, path):
        self.name, self.env, self.path = name, env, path

    def names(self):
        return [n for n in self.env.vars if not n.startswith(' ')]


def read_stl(path, pos):
    try:
        data = open(path, 'rb').read()
    except OSError as e:
        raise FormaError("can't read '%s': %s" % (path, e.strerror), pos)
    tris = []
    if len(data) >= 84 and 84 + 50 * struct.unpack('<I', data[80:84])[0] == len(data):
        n = struct.unpack('<I', data[80:84])[0]
        for i in range(n):
            f = struct.unpack('<12f', data[84 + 50 * i: 84 + 50 * i + 48])
            tris.append([tuple(f[3:6]), tuple(f[6:9]), tuple(f[9:12])])
    else:
        try:
            words = data.decode('utf-8', 'replace').split()
        except Exception:
            words = []
        verts = []
        for i, w in enumerate(words):
            if w == 'vertex':
                try:
                    verts.append(tuple(float(x) for x in words[i + 1:i + 4]))
                except ValueError:
                    raise FormaError("'%s' is not a valid STL file" % os.path.basename(path), pos)
        if not verts or len(verts) % 3:
            raise FormaError("'%s' is not a valid STL file" % os.path.basename(path), pos)
        tris = [verts[i:i + 3] for i in range(0, len(verts), 3)]
    out = [q for q in (make_poly(t) for t in tris) if q]
    if not out:
        raise FormaError("'%s' has no triangles" % os.path.basename(path), pos)
    return out


def open_edges(polys):
    """How many edges have no matching opposite edge (0 for a closed, printable mesh)."""
    from collections import Counter
    key = lambda v: (round(v[0], 4), round(v[1], 4), round(v[2], 4))
    edges = Counter()
    for p in polys:
        vs = [key(v) for v in p.v]
        for i in range(len(vs)):
            a, b = vs[i], vs[(i + 1) % len(vs)]
            if a != b:
                edges[(a, b)] += 1
    return sum(1 for (a, b), n in edges.items() if edges.get((b, a), 0) != n)


# ---- OBJ --------------------------------------------------------------------------

def read_mtl(path):
    colors, name = {}, None
    try:
        lines = open(path, encoding='utf-8', errors='replace').read().split('\n')
    except OSError:
        return colors
    for line in lines:
        parts = line.split('#', 1)[0].split()
        if not parts:
            continue
        if parts[0] == 'newmtl':
            name = ' '.join(parts[1:])
        elif parts[0] == 'Kd' and name is not None and len(parts) >= 4:
            try:
                r, g, b = (min(1.0, max(0.0, float(x))) for x in parts[1:4])
                colors[name] = '#%02x%02x%02x' % (round(r * 255), round(g * 255), round(b * 255))
            except ValueError:
                pass
    return colors


def read_obj(path, pos):
    name = os.path.basename(path)
    try:
        lines = open(path, encoding='utf-8', errors='replace').read().split('\n')
    except OSError as e:
        raise FormaError("can't read '%s': %s" % (path, e.strerror), pos)
    verts, out, mtl, color = [], [], {}, None
    for lineno, line in enumerate(lines, 1):
        parts = line.split('#', 1)[0].split()
        if not parts:
            continue
        kind = parts[0]
        try:
            if kind == 'v':
                verts.append((float(parts[1]), float(parts[2]), float(parts[3])))
            elif kind == 'f':
                idx = []
                for tok in parts[1:]:
                    i = int(tok.split('/')[0])
                    i = i - 1 if i > 0 else len(verts) + i
                    if not 0 <= i < len(verts):
                        raise FormaError("%s line %d: the face uses vertex %s, which doesn't exist"
                                         % (name, lineno, tok), pos)
                    idx.append(i)
                pts = [verts[i] for i in idx]
                for tri in (fan(pts) if len(pts) > 3 else [pts]):
                    q = make_poly(tri, color)
                    if q:
                        out.append(q)
            elif kind == 'mtllib':
                mtl.update(read_mtl(os.path.join(os.path.dirname(path), ' '.join(parts[1:]))))
            elif kind == 'usemtl':
                color = mtl.get(' '.join(parts[1:]))
        except (ValueError, IndexError):
            raise FormaError("%s line %d: can't read '%s'" % (name, lineno, line.strip()[:40]), pos)
    if not out:
        raise FormaError("'%s' has no faces" % name, pos)
    return out


# ---- SVG --------------------------------------------------------------------------

SVG_NUM = re.compile(r'[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?')
SVG_UNIT_MM = {'mm': 1.0, 'cm': 10.0, 'in': 25.4, 'pt': 25.4 / 72, 'pc': 25.4 / 6}
SVG_SKIP = {'defs', 'clipPath', 'mask', 'symbol', 'style', 'title', 'desc', 'metadata', 'pattern',
            'marker', 'linearGradient', 'radialGradient', 'filter', 'text', 'image', 'script'}


def svg_length(text, px_mm):
    m = re.match(r'\s*([-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?)\s*([a-z%]*)\s*$', text or '')
    if not m:
        return None
    v, unit = float(m.group(1)), m.group(2)
    if unit in ('', 'px'):
        return v * px_mm
    return v * SVG_UNIT_MM[unit] if unit in SVG_UNIT_MM else None


def svg_float(text, default=0.0):
    m = SVG_NUM.match((text or '').strip())
    return float(m.group()) if m else default


def aff_mul(m, n):
    a, b, c, d, e, f = m
    A, B, C, D, E, F = n
    return (a * A + c * B, b * A + d * B, a * C + c * D, b * C + d * D, a * E + c * F + e, b * E + d * F + f)


def svg_transform(text):
    m = (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
    for name, args in re.findall(r'(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)', text or ''):
        v = [float(x) for x in SVG_NUM.findall(args)]
        if not v:
            continue
        if name == 'matrix' and len(v) == 6:
            t = tuple(v)
        elif name == 'translate':
            t = (1, 0, 0, 1, v[0], v[1] if len(v) > 1 else 0)
        elif name == 'scale':
            t = (v[0], 0, 0, v[1] if len(v) > 1 else v[0], 0, 0)
        elif name == 'rotate':
            a = math.radians(v[0])
            t = (math.cos(a), math.sin(a), -math.sin(a), math.cos(a), 0, 0)
            if len(v) == 3:
                t = aff_mul(aff_mul((1, 0, 0, 1, v[1], v[2]), t), (1, 0, 0, 1, -v[1], -v[2]))
        elif name == 'skewX':
            t = (1, 0, math.tan(math.radians(v[0])), 1, 0, 0)
        elif name == 'skewY':
            t = (1, math.tan(math.radians(v[0])), 0, 1, 0, 0)
        else:
            continue
        m = aff_mul(m, t)
    return m


def svg_arc(x1, y1, rx, ry, phi, fa, fs, x2, y2, segs):
    if rx == 0 or ry == 0 or (x1 == x2 and y1 == y2):
        return [(x2, y2)]
    rx, ry = abs(rx), abs(ry)
    cp, sp = math.cos(math.radians(phi)), math.sin(math.radians(phi))
    dx, dy = (x1 - x2) / 2, (y1 - y2) / 2
    x1p, y1p = cp * dx + sp * dy, -sp * dx + cp * dy
    lam = x1p * x1p / (rx * rx) + y1p * y1p / (ry * ry)
    if lam > 1:
        rx, ry = rx * math.sqrt(lam), ry * math.sqrt(lam)
    num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p
    den = rx * rx * y1p * y1p + ry * ry * x1p * x1p
    coef = math.sqrt(max(0.0, num / den)) if den else 0.0
    if fa == fs:
        coef = -coef
    cxp, cyp = coef * rx * y1p / ry, -coef * ry * x1p / rx
    cx, cy = cp * cxp - sp * cyp + (x1 + x2) / 2, sp * cxp + cp * cyp + (y1 + y2) / 2
    ang = lambda ux, uy, vx, vy: math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
    t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry)
    dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry)
    if not fs and dt > 0:
        dt -= 2 * math.pi
    elif fs and dt < 0:
        dt += 2 * math.pi
    n = segs(abs(dt) * max(rx, ry))
    pts = []
    for k in range(1, n):
        t = t1 + dt * k / n
        ex, ey = rx * math.cos(t), ry * math.sin(t)
        pts.append((cx + cp * ex - sp * ey, cy + sp * ex + cp * ey))
    pts.append((x2, y2))
    return pts


def bezier(p0, p1, p2, p3, segs):
    length = sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in ((p0, p1), (p1, p2), (p2, p3)))
    n = segs(length)
    out = []
    for k in range(1, n + 1):
        t = k / n
        u = 1 - t
        out.append((u ** 3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t ** 3 * p3[0],
                    u ** 3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t ** 3 * p3[1]))
    return out


def svg_path(d, segs):
    """Parses path data into closed sub-paths (lists of points in user units)."""
    i, n = 0, len(d)
    subpaths, cur = [], []
    x = y = sx = sy = 0.0
    cmd = last = None
    c2 = q1 = None

    def skip():
        nonlocal i
        while i < n and d[i] in ' \t\r\n,':
            i += 1

    def num():
        nonlocal i
        skip()
        m = SVG_NUM.match(d, i)
        if not m:
            raise ValueError('expected a number at character %d' % i)
        i = m.end()
        return float(m.group())

    def flag():
        nonlocal i
        skip()
        if i < n and d[i] in '01':
            i += 1
            return d[i - 1] == '1'
        raise ValueError('expected an arc flag 0 or 1 at character %d' % i)

    def finish():
        nonlocal cur
        if len(cur) >= 3:
            subpaths.append(cur)
        cur = []

    while True:
        skip()
        if i >= n:
            break
        ch = d[i]
        if ch.isalpha():
            cmd = ch
            i += 1
        elif cmd is None or cmd in 'Zz':
            raise ValueError("path data must start with a command like 'M'")
        elif cmd == 'M':
            cmd = 'L'
        elif cmd == 'm':
            cmd = 'l'
        rel = cmd.islower()
        C = cmd.upper()
        ox, oy = (x, y) if rel else (0.0, 0.0)
        if C != 'M' and not cur and C != 'Z':
            cur = [(x, y)]
        if C == 'M':
            finish()
            x, y = num() + ox, num() + oy
            sx, sy = x, y
            cur = [(x, y)]
        elif C == 'L':
            x, y = num() + ox, num() + oy
            cur.append((x, y))
        elif C == 'H':
            x = num() + ox
            cur.append((x, y))
        elif C == 'V':
            y = num() + oy
            cur.append((x, y))
        elif C in 'CS':
            if C == 'C':
                p1 = (num() + ox, num() + oy)
            else:
                p1 = (2 * x - c2[0], 2 * y - c2[1]) if last in ('C', 'S') else (x, y)
            p2 = (num() + ox, num() + oy)
            p3 = (num() + ox, num() + oy)
            cur += bezier((x, y), p1, p2, p3, segs)
            c2 = p2
            x, y = p3
        elif C in 'QT':
            if C == 'Q':
                q = (num() + ox, num() + oy)
            else:
                q = (2 * x - q1[0], 2 * y - q1[1]) if last in ('Q', 'T') else (x, y)
            p3 = (num() + ox, num() + oy)
            p1 = (x + 2 / 3 * (q[0] - x), y + 2 / 3 * (q[1] - y))
            p2 = (p3[0] + 2 / 3 * (q[0] - p3[0]), p3[1] + 2 / 3 * (q[1] - p3[1]))
            cur += bezier((x, y), p1, p2, p3, segs)
            q1 = q
            x, y = p3
        elif C == 'A':
            rx, ry, phi = num(), num(), num()
            fa, fs = flag(), flag()
            nx, ny = num() + ox, num() + oy
            cur += svg_arc(x, y, rx, ry, phi, fa, fs, nx, ny, segs)
            x, y = nx, ny
        elif C == 'Z':
            finish()
            x, y = sx, sy
        else:
            raise ValueError("unknown path command '%s'" % cmd)
        last = C
    finish()
    return subpaths


def read_svg(path, pos, dpi=96.0):
    """Returns a list of (element description, [closed outlines in mm])."""
    name = os.path.basename(path)
    try:
        root = ET.parse(path).getroot()
    except (ET.ParseError, OSError) as e:
        raise FormaError("can't read '%s': %s" % (name, e), pos)
    tag = lambda el: el.tag.split('}')[-1]
    px = 25.4 / dpi
    W, H = svg_length(root.get('width'), px), svg_length(root.get('height'), px)
    vb = [float(v) for v in SVG_NUM.findall(root.get('viewBox') or '')]
    if len(vb) == 4 and vb[2] > 0 and vb[3] > 0:
        sxm = W / vb[2] if W else None
        sym = H / vb[3] if H else None
        sxm = sxm or sym or px
        sym = sym or sxm
        base = (sxm, 0, 0, -sym, -vb[0] * sxm, (vb[1] + vb[3]) * sym)
    else:
        top = (H / px) if H else 0.0
        base = (px, 0, 0, -px, 0, top * px)
    scale_est = math.sqrt(abs(base[0] * base[3]))
    fs = quality[0] / 3

    def segs(length_user):
        return max(4, min(96, int(math.ceil(length_user * scale_est / fs))))

    found = []

    def walk(el, ctm):
        t = tag(el)
        style = el.get('style') or ''
        if t in SVG_SKIP or el.get('display') == 'none' or 'display:none' in style.replace(' ', ''):
            return
        ctm = aff_mul(ctm, svg_transform(el.get('transform')))
        label = '<%s%s>' % (t, ' id="%s"' % el.get('id') if el.get('id') else '')
        outlines = []
        try:
            if t == 'path':
                outlines = svg_path(el.get('d') or '', segs)
            elif t == 'rect':
                x0, y0 = svg_float(el.get('x')), svg_float(el.get('y'))
                w, h = svg_float(el.get('width')), svg_float(el.get('height'))
                rx, ry = el.get('rx'), el.get('ry')
                rx = svg_float(rx if rx is not None else ry)
                ry = svg_float(ry if ry is not None else el.get('rx'))
                rx, ry = min(rx, w / 2), min(ry, h / 2)
                if w > 0 and h > 0:
                    if rx > 0 and ry > 0:
                        pts = []
                        n = segs(math.pi / 2 * max(rx, ry))
                        for cx, cy, a0 in ((x0 + w - rx, y0 + ry, -90), (x0 + w - rx, y0 + h - ry, 0),
                                           (x0 + rx, y0 + h - ry, 90), (x0 + rx, y0 + ry, 180)):
                            for k in range(n + 1):
                                a = math.radians(a0 + 90 * k / n)
                                pts.append((cx + rx * math.cos(a), cy + ry * math.sin(a)))
                        outlines = [pts]
                    else:
                        outlines = [[(x0, y0), (x0 + w, y0), (x0 + w, y0 + h), (x0, y0 + h)]]
            elif t in ('circle', 'ellipse'):
                cx, cy = svg_float(el.get('cx')), svg_float(el.get('cy'))
                if t == 'circle':
                    rx = ry = svg_float(el.get('r'))
                else:
                    rx, ry = svg_float(el.get('rx')), svg_float(el.get('ry'))
                if rx > 0 and ry > 0:
                    n = segments_for(max(rx, ry) * scale_est)
                    outlines = [[(cx + rx * math.cos(2 * math.pi * k / n), cy + ry * math.sin(2 * math.pi * k / n))
                                 for k in range(n)]]
            elif t in ('polygon', 'polyline'):
                v = [float(x) for x in SVG_NUM.findall(el.get('points') or '')]
                outlines = [list(zip(v[0::2], v[1::2]))]
        except ValueError as e:
            raise FormaError('%s: %s in %s' % (name, e, label), pos)
        mm = []
        for o in outlines:
            a, b, c, d, e, f = aff_mul(base, ctm)
            mm.append([(a * px_ + c * py_ + e, b * px_ + d * py_ + f) for px_, py_ in o])
        if mm:
            found.append((label, mm))
        for child in el:
            walk(child, ctm)

    walk(root, (1.0, 0.0, 0.0, 1.0, 0.0, 0.0))
    return found


# ---- 3MF --------------------------------------------------------------------------

UNIT_3MF = {'micron': 0.001, 'millimeter': 1.0, 'centimeter': 10.0, 'inch': 25.4, 'foot': 304.8, 'meter': 1000.0}
M4_ID = ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0), (0.0, 0.0, 0.0))


def tf_3mf(text):
    """3MF transform: 12 numbers, rows of a 4x3 matrix applied to row vectors [x y z 1]."""
    v = [float(x) for x in (text or '').split()]
    if len(v) != 12:
        return M4_ID
    return (tuple(v[0:3]), tuple(v[3:6]), tuple(v[6:9]), tuple(v[9:12]))


def tf_mul(a, b):
    """First a, then b."""
    rows = []
    for i in range(4):
        r = [sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)]
        if i == 3:
            r = [r[j] + b[3][j] for j in range(3)]
        rows.append(tuple(r))
    return tuple(rows)


def tf_apply(m, p):
    x, y, z = p
    return (x * m[0][0] + y * m[1][0] + z * m[2][0] + m[3][0],
            x * m[0][1] + y * m[1][1] + z * m[2][1] + m[3][1],
            x * m[0][2] + y * m[1][2] + z * m[2][2] + m[3][2])


def read_3mf(path, pos, only=None):
    """Returns (list of polygon sets — one per build item, list of object names)."""
    name = os.path.basename(path)
    try:
        zf = zipfile.ZipFile(path)
    except (zipfile.BadZipFile, OSError):
        raise FormaError("'%s' is not a valid 3MF file (it should be a zip archive)" % name, pos)
    if sum(i.file_size for i in zf.infolist()) > 2_000_000_000:
        raise FormaError("'%s' unpacks to more than 2 GB — refusing to read it" % name, pos)
    names = {n.lower(): n for n in zf.namelist()}
    local = lambda el: el.tag.split('}')[-1]

    def attr(el, suffix):
        for k, v in el.attrib.items():
            if k == suffix or k.endswith('}' + suffix):
                return v
        return None

    root_path = '3D/3dmodel.model'
    if '_rels/.rels' in names:
        try:
            for rel in ET.fromstring(zf.read(names['_rels/.rels'])):
                if (rel.get('Type') or '').endswith('/3dmodel'):
                    root_path = (rel.get('Target') or root_path).lstrip('/')
                    break
        except ET.ParseError:
            pass

    models = {}

    def load(mpath):
        key = mpath.lstrip('/').lower()
        if key in models:
            return models[key]
        if key not in names:
            raise FormaError("'%s' refers to '%s', which is missing from the archive" % (name, mpath), pos)
        try:
            root = ET.fromstring(zf.read(names[key]))
        except ET.ParseError as e:
            raise FormaError("'%s': broken XML in %s (%s)" % (name, mpath, e), pos)
        objects, groups = {}, {}
        for el in root.iter():
            t = local(el)
            if t == 'object':
                objects[el.get('id')] = el
            elif t in ('basematerials', 'colorgroup'):
                cols = []
                for c in el:
                    col = (c.get('displaycolor') if t == 'basematerials' else c.get('color')) or ''
                    col = col.strip().lower()
                    cols.append(col if re.fullmatch(r'#[0-9a-f]{6}([0-9a-f]{2})?', col) else None)
                groups[el.get('id')] = cols
        models[key] = (root, objects, groups)
        return models[key]

    def color_of(groups, pid, idx):
        try:
            return groups[pid][int(idx)] if pid in groups else None
        except (ValueError, IndexError, TypeError):
            return None

    def mesh(mkey, oid, m, depth, out):
        if depth > 32:
            raise FormaError("'%s': components are nested too deeply (a loop?)" % name, pos)
        root, objects, groups = load(mkey)
        obj = objects.get(oid)
        if obj is None:
            raise FormaError("'%s': object id %s is missing in %s" % (name, oid, mkey), pos)
        opid, oidx = obj.get('pid'), obj.get('pindex', '0')
        for child in obj:
            t = local(child)
            if t == 'mesh':
                part_polys = []
                out.append(part_polys)
                verts, tris = [], []
                for part in child:
                    if local(part) == 'vertices':
                        verts = [tf_apply(m, (float(v.get('x')), float(v.get('y')), float(v.get('z')))) for v in part]
                    elif local(part) == 'triangles':
                        tris = list(part)
                for tri in tris:
                    try:
                        pts = [verts[int(tri.get(k))] for k in ('v1', 'v2', 'v3')]
                    except (IndexError, TypeError, ValueError):
                        raise FormaError("'%s': a triangle uses a vertex that doesn't exist" % name, pos)
                    col = color_of(groups, tri.get('pid', opid), tri.get('p1', oidx))
                    q = make_poly(pts, col)
                    if q:
                        part_polys.append(q)
            elif t == 'components':
                for comp in child:
                    sub = attr(comp, 'path')
                    mesh(sub if sub else mkey, comp.get('objectid'), tf_mul(tf_3mf(comp.get('transform')), m),
                         depth + 1, out)

    root, objects, _ = load(root_path)
    unit = UNIT_3MF.get(root.get('unit', 'millimeter'), 1.0)
    items = [el for el in root.iter() if local(el) == 'item']
    available = []
    sets = []
    for item in items:
        sub = attr(item, 'path')
        mkey = sub if sub else root_path
        oid = item.get('objectid')
        obj = load(mkey)[1].get(oid)
        oname = (obj.get('name') if obj is not None else None) or 'object %s' % oid
        available.append(oname)
        if only is not None and oname != only:
            continue
        parts = []
        mesh(mkey, oid, tf_3mf(item.get('transform')), 0, parts)
        for polys in parts:
            if unit != 1.0:
                polys = [q for q in (make_poly([(x * unit, y * unit, z * unit) for x, y, z in p.v], p.c)
                                     for p in polys) if q]
            sets.append(polys)
    if only is not None and not sets:
        raise FormaError("'%s' has no object named '%s'%s. Objects: %s"
                         % (name, only, suggest(only, available), ', '.join(available) or 'none'), pos)
    if not any(sets):
        raise FormaError("'%s' has no triangles" % name, pos)
    return sets, available


def point_in_outline(p, poly):
    x, y = p
    inside = False
    for i in range(len(poly)):
        (x1, y1), (x2, y2) = poly[i - 1], poly[i]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


class Builtin:
    def __init__(self, name, fn):
        self.name, self.fn = name, fn


class BBox:
    def __init__(self, lo, hi):
        self.lo, self.hi = lo, hi

    def get(self, name, pos):
        lo, hi = self.lo, self.hi
        props = {
            'x': Q(hi[0] - lo[0], 'len'), 'y': Q(hi[1] - lo[1], 'len'), 'z': Q(hi[2] - lo[2], 'len'),
            'width': Q(hi[0] - lo[0], 'len'), 'depth': Q(hi[1] - lo[1], 'len'), 'height': Q(hi[2] - lo[2], 'len'),
            'minX': Q(lo[0], 'len'), 'minY': Q(lo[1], 'len'), 'minZ': Q(lo[2], 'len'),
            'maxX': Q(hi[0], 'len'), 'maxY': Q(hi[1], 'len'), 'maxZ': Q(hi[2], 'len'),
            'min': [Q(c, 'len') for c in lo], 'max': [Q(c, 'len') for c in hi],
            'center': [Q((a + b) / 2, 'len') for a, b in zip(lo, hi)],
        }
        if name not in props:
            raise FormaError("bbox has no property '%s'%s" % (name, suggest(name, props)), pos)
        return props[name]


I3 = ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0))


def mat_mul(a, b):
    return tuple(tuple(sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)) for i in range(3))


def mat_det(m):
    return (m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
            - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
            + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]))


def rot_x(a):
    c, s = math.cos(a), math.sin(a)
    return ((1, 0, 0), (0, c, -s), (0, s, c))


def rot_y(a):
    c, s = math.cos(a), math.sin(a)
    return ((c, 0, s), (0, 1, 0), (-s, 0, c))


def rot_z(a):
    c, s = math.cos(a), math.sin(a)
    return ((c, -s, 0), (s, c, 0), (0, 0, 1))


class Shape:
    """A solid. Rotation/scale are applied around the shape's own origin;
    .at() moves that origin. So the order of .at() and .rotate() does not matter."""

    def __init__(self, polys, M=I3, pos=(0.0, 0.0, 0.0), color=None, is2d=False):
        self.polys, self.M, self.pos, self.color, self.is2d = polys, M, pos, color, is2d
        self._w = None

    def derive(self, M=None, pos=None, color=None):
        return Shape(self.polys, M if M is not None else self.M, pos if pos is not None else self.pos,
                     color if color is not None else self.color, self.is2d)

    def world(self):
        if self._w is None:
            M, (px, py, pz), col = self.M, self.pos, self.color
            if M is I3 and px == py == pz == 0 and col is None:
                self._w = self.polys
            else:
                flip = mat_det(M) < 0
                out = []
                for p in self.polys:
                    vs = [(M[0][0] * x + M[0][1] * y + M[0][2] * z + px,
                           M[1][0] * x + M[1][1] * y + M[1][2] * z + py,
                           M[2][0] * x + M[2][1] * y + M[2][2] * z + pz) for (x, y, z) in p.v]
                    if flip:
                        vs.reverse()
                    q = make_poly(vs, col if col is not None else p.c)
                    if q:
                        out.append(q)
                self._w = out
        return self._w


def typename(v):
    if isinstance(v, Q):
        return {'len': 'a length', 'area': 'an area', 'vol': 'a volume', 'angle': 'an angle', None: 'a number'}[v.dim]
    if isinstance(v, bool):
        return 'true/false'
    if isinstance(v, str):
        return 'text'
    if isinstance(v, list):
        return 'a list'
    if isinstance(v, Shape):
        return 'a shape'
    if isinstance(v, Enum):
        return "the option '%r'" % v
    if isinstance(v, (Component, Builtin, Closure)):
        return 'a function'
    if isinstance(v, BBox):
        return 'a bounding box'
    if isinstance(v, Module):
        return "the module '%s'" % v.name
    if v is None:
        return 'nothing'
    return type(v).__name__


def show(v):
    if isinstance(v, bool):
        return 'true' if v else 'false'
    if isinstance(v, list):
        return '[' + ', '.join(show(x) for x in v) + ']'
    if isinstance(v, str):
        return v
    if isinstance(v, Shape):
        bb = bbox_of(v.world())
        if bb:
            return 'Shape(size: %s x %s x %s)' % tuple(Q(bb[1][k] - bb[0][k], 'len') for k in range(3))
        return 'Shape(empty)'
    return repr(v)


def suggest(name, options):
    m = difflib.get_close_matches(name, list(options), n=1, cutoff=0.6)
    return " (did you mean '%s'?)" % m[0] if m else ''


# =============================================================================
# Interpreter
# =============================================================================

COLORS = {'white': '#f4f6f8', 'black': '#1d1f22', 'red': '#d64541', 'orange': '#f08a24', 'yellow': '#f4d03f',
          'green': '#3fa34d', 'blue': '#3a78c9', 'purple': '#8e5bc5', 'pink': '#f29bb8', 'brown': '#7b4a2e',
          'gray': '#8a9099', 'grey': '#8a9099', 'silver': '#c4cad2', 'gold': '#d4a72c'}

REQUIRED = object()


class Env:
    def __init__(self, parent=None):
        self.vars, self.parent = {}, parent

    def lookup(self, name):
        e = self
        while e:
            if name in e.vars:
                return e.vars[name]
            e = e.parent
        raise KeyError(name)

    def names(self):
        out, e = set(), self
        while e:
            out |= set(e.vars)
            e = e.parent
        return out

    def define(self, name, val, pos):
        if name in self.vars:
            raise FormaError("'%s' is already defined here; pick another name" % name, pos)
        self.vars[name] = val


class Args:
    def __init__(self, fname, args, pos, allowed, positional=()):
        self.f, self.pos, self.vals = fname, pos, {}
        pi = 0
        for label, val, apos in args:
            if label is None:
                if pi >= len(positional):
                    hint = ', '.join(a + ':' for a in allowed)
                    raise FormaError('%s: add a label to this value (%s)' % (fname, hint), apos)
                label = positional[pi]
                pi += 1
            if label not in allowed:
                raise FormaError("%s has no parameter '%s'%s. Available: %s"
                                 % (fname, label, suggest(label, allowed), ', '.join(allowed)), apos)
            if label in self.vals:
                raise FormaError("%s: '%s' is given twice" % (fname, label), apos)
            self.vals[label] = (val, apos)

    def has(self, label):
        return label in self.vals

    def raw(self, label, default=REQUIRED):
        if label not in self.vals:
            if default is REQUIRED:
                raise FormaError("%s needs '%s:'" % (self.f, label), self.pos)
            return default
        return self.vals[label][0]

    def _q(self, label, default, dim, what):
        if label not in self.vals:
            if default is REQUIRED:
                raise FormaError("%s needs '%s:' (%s)" % (self.f, label, what), self.pos)
            return default
        v, apos = self.vals[label]
        if not isinstance(v, Q) or (v.dim is not None and v.dim != dim):
            raise FormaError('%s: %s: must be %s, got %s (%s)' % (self.f, label, what, typename(v), show(v)), apos)
        return v.v

    def length(self, label, default=REQUIRED):
        return self._q(label, default, 'len', 'a length like 10mm')

    def angle(self, label, default=REQUIRED):
        return self._q(label, default, 'angle', 'an angle like 45deg')

    def number(self, label, default=REQUIRED):
        return self._q(label, default, None, 'a plain number')

    def flag(self, label, default=False):
        v = self.raw(label, default)
        if not isinstance(v, bool):
            raise FormaError('%s: %s: must be true or false' % (self.f, label), self.vals[label][1])
        return v

    def positive(self, label, value):
        if value <= 0:
            raise FormaError('%s: %s must be greater than 0' % (self.f, label),
                             self.vals[label][1] if label in self.vals else self.pos)
        return value

    def radius(self, r='r', d='d', default=REQUIRED):
        if self.has(r) and self.has(d):
            raise FormaError('%s: give either %s: or %s:, not both' % (self.f, r, d), self.pos)
        if self.has(d):
            return self.positive(d, self.length(d)) / 2
        if self.has(r) or default is REQUIRED:
            if not self.has(r):
                raise FormaError("%s needs a size: '%s:' (radius) or '%s:' (diameter)" % (self.f, r, d), self.pos)
            return self.positive(r, self.length(r))
        return default


def flatten_shapes(v, out):
    if isinstance(v, Shape):
        out.append(v)
    elif isinstance(v, list):
        for x in v:
            flatten_shapes(x, out)


class Interp:
    def __init__(self, overrides=None, path=None):
        self.overrides = overrides or {}
        self.modules, self.loading, self.module_depth = {}, [], 0
        self.call_env = None
        self.params = {}
        self.log = []
        self.exported = None
        self.func_depth = 0
        self.builtins = Env()
        for name in dir(self):
            if name.startswith('b_'):
                self.builtins.vars[name[2:]] = Builtin(name[2:], getattr(self, name))
        self.builtins.vars['Cube'] = self.builtins.vars['Box']
        self.builtins.vars['Group'] = self.builtins.vars['Union']
        self.builtins.vars['Square'] = self.builtins.vars['Rect']
        self.builtins.vars['pi'] = Q(math.pi)
        self.globals = Env(self.builtins)
        self.path = os.path.abspath(path) if path else None
        self.globals.vars[' dir'] = os.path.dirname(self.path) if path else os.getcwd()

    # ---- running ----------------------------------------------------------

    def run(self, prog):
        declared = [st[2] for st in prog if st[0] == 'param']
        for name in self.overrides:
            if name not in declared:
                raise FormaError("-D %s: there is no 'param %s' in the file%s" % (name, name, suggest(name, declared)))
        top = []
        for st in prog:
            self.exec(st, self.globals, top)
        if self.exported is not None:
            result = self.exported
        elif not top:
            raise FormaError("the file doesn't create any shapes — write a shape like Sphere(r: 10mm), or use 'export'")
        else:
            result = combine(top, 'the file', None)
        if result.is2d:
            raise FormaError('the result is a flat 2D shape, which cannot be printed — '
                             'make it 3D with .extrude(height: 5mm) or .revolve()')
        return result

    def do_import(self, st, env):
        pos, rel, alias = st[1], st[2], st[3]
        if ' dir' not in env.vars:
            raise FormaError('import must be at the top of the file, not inside a block', pos)
        if not rel.endswith('.forma'):
            raise FormaError('import loads .forma files; for meshes use Import("%s") as a shape' % rel, pos)
        full = os.path.normpath(os.path.join(env.vars[' dir'], rel))
        if not os.path.isfile(full):
            raise FormaError("can't find '%s' (looked for %s)" % (rel, full), pos)
        mod = self.load_module(full, pos)
        if alias:
            env.define(alias, mod, pos)
            return
        for name in mod.names():
            if name in env.vars:
                stem = os.path.splitext(os.path.basename(rel))[0]
                raise FormaError("'%s' from %s clashes with a name defined here — "
                                 "use: import \"%s\" as %s" % (name, rel, rel, stem.replace('-', '_')), pos)
            env.vars[name] = mod.env.vars[name]

    def load_module(self, full, pos):
        if full in self.modules:
            return self.modules[full]
        if full in self.loading or full == self.path:
            chain = ' → '.join(os.path.basename(p) for p in self.loading + [full])
            raise FormaError('import cycle: %s' % chain, pos)
        with open(full, encoding='utf-8') as f:
            src = f.read()
        prog = Parser(lex(src, full)).program()
        env = Env(self.builtins)
        env.vars[' dir'] = os.path.dirname(full)
        self.loading.append(full)
        self.module_depth += 1
        try:
            for st in prog:
                self.exec(st, env, [])
        finally:
            self.module_depth -= 1
            self.loading.pop()
        mod = Module(os.path.splitext(os.path.basename(full))[0], env, full)
        self.modules[full] = mod
        return mod

    def b_Import(self, argv, clo, pos):
        a = Args('Import', argv, pos, ['file', 'center', 'up', 'dpi', 'object'], ['file'])
        rel = a.raw('file')
        if not isinstance(rel, str):
            raise FormaError('Import needs a file name in quotes, like Import("part.stl")', pos)
        if rel.endswith('.forma'):
            raise FormaError('to use code from another file, write at the top: import "%s"' % rel, pos)
        ext = os.path.splitext(rel)[1].lower()
        if ext not in ('.stl', '.obj', '.svg', '.3mf'):
            raise FormaError("Import reads .stl, .obj, .3mf and .svg; '%s' is not supported yet" % os.path.basename(rel), pos)
        if a.has('object') and ext != '.3mf':
            raise FormaError('Import: object: is only for .3mf files', a.vals['object'][1])
        env = self.call_env
        base = env.lookup(' dir') if env else os.getcwd()
        full = os.path.normpath(os.path.join(base, rel))
        if not os.path.isfile(full):
            raise FormaError("can't find '%s' (looked for %s)" % (rel, full), pos)
        if ext == '.svg':
            if a.has('up'):
                raise FormaError("Import: up: is for 3D files; an SVG is flat", a.vals['up'][1])
            dpi = a.number('dpi', 96.0)
            if dpi <= 0:
                raise FormaError('Import: dpi: must be greater than 0', a.vals['dpi'][1])
            shape = self.svg_to_shape(full, pos, dpi)
        else:
            if a.has('dpi'):
                raise FormaError('Import: dpi: is only for SVG files', a.vals['dpi'][1])
            if ext == '.3mf':
                only = a.raw('object', None)
                if only is not None and not isinstance(only, str):
                    raise FormaError('Import: object: needs a name in quotes', a.vals['object'][1])
                sets, _ = read_3mf(full, pos, only)
                polys = csg_union(sets)
            else:
                polys = read_stl(full, pos) if ext == '.stl' else read_obj(full, pos)
            holes = open_edges(polys)
            if holes:
                self.log.append({'line': pos[0], 'kind': 'warning',
                                 'text': "%s is not a closed mesh (%d open edges) — Difference/Union with it "
                                         "may give wrong results" % (os.path.basename(rel), holes)})
            shape = Shape(polys)
            up = a.raw('up', Enum('z'))
            if not isinstance(up, Enum) or up.name not in ('y', 'z'):
                raise FormaError('Import: up: must be .z (default) or .y (Blender and most game tools)', pos)
            if up.name == 'y':
                shape = Shape(shape.derive(M=rot_x(math.pi / 2)).world())
        if a.flag('center'):
            bb = bbox_of(shape.world())
            cx, cy = (bb[0][0] + bb[1][0]) / 2, (bb[0][1] + bb[1][1]) / 2
            shape = Shape(shape.derive(pos=(-cx, -cy, 0.0)).world(), is2d=shape.is2d)
        return shape

    def svg_to_shape(self, full, pos, dpi):
        elements = read_svg(full, pos, dpi)
        name = os.path.basename(full)
        parts = []
        for label, outlines in elements:
            rings = []
            for o in outlines:
                o = clean_outline(o)
                if len(o) < 3:
                    continue
                area = sum(o[i - 1][0] * o[i][1] - o[i][0] * o[i - 1][1] for i in range(len(o))) / 2
                if abs(area) > 1e-6:
                    rings.append((abs(area), o))
            if not rings:
                continue
            # nesting depth decides what is filled: outline, hole, island in a hole, ...
            depth = [sum(1 for j, (ar2, o2) in enumerate(rings) if j != i and ar2 > ar and point_in_outline(o[0], o2))
                     for i, (ar, o) in enumerate(rings)]
            try:
                levels = {}
                for (ar, o), dp in zip(rings, depth):
                    levels.setdefault(dp, []).append(prism2d(o, '%s %s' % (name, label), pos))
            except FormaError as e:
                raise FormaError('%s %s: an outline crosses itself, so it cannot be filled' % (name, label), pos)
            result = []
            for dp in sorted(levels):
                group = csg_union(levels[dp])
                if dp == 0:
                    result = group
                elif dp % 2:
                    result = csg_subtract(result, stretch_z(group))
                else:
                    result = csg_union([result, group])
            parts.append(result)
        if not parts:
            raise FormaError("'%s' has no filled shapes (paths, rects, circles or polygons)" % name, pos)
        return Shape(csg_union(parts), is2d=True)

    def run_block(self, stmts, env, collect):
        for st in stmts:
            self.exec(st, env, collect)

    def exec(self, st, env, collect):
        kind, pos = st[0], st[1]
        if kind == 'expr':
            flatten_shapes(self.eval(st[2], env), collect)
        elif kind == 'let':
            env.define(st[2], self.eval(st[3], env), pos)
        elif kind == 'param' and self.module_depth:
            env.define(st[2], self.eval(st[3], env), pos)  # params of a library are just constants
        elif kind == 'param':
            name = st[2]
            val = self.overrides[name] if name in self.overrides else self.eval(st[3], env)
            self.params[name] = val
            env.define(name, val, pos)
        elif kind == 'component':
            env.define(st[2], Component(st[2], st[3], st[4], env, pos), pos)
        elif kind == 'func':
            env.define(st[2], Function(st[2], st[3], st[4], env, pos), pos)
        elif kind == 'return':
            if self.func_depth == 0:
                raise FormaError("'return' can only be used inside a func", pos)
            raise ReturnSignal(self.eval(st[2], env))
        elif kind == 'import':
            self.do_import(st, env)
        elif kind == 'export' and self.module_depth:
            pass  # a library's export is ignored when it is imported
        elif kind == 'export':
            v = self.eval(st[2], env)
            shapes = []
            flatten_shapes(v, shapes)
            if not shapes:
                raise FormaError('export needs a shape, got %s' % typename(v), pos)
            self.exported = combine(shapes, 'export', pos)
        elif kind == 'for':
            seq = self.eval(st[3], env)
            if not isinstance(seq, list):
                raise FormaError("'for' needs a list or range like 0..<4, got %s" % typename(seq), pos)
            for item in seq:
                inner = Env(env)
                inner.define(st[2], item, pos)
                self.run_block(st[4], inner, collect)
        elif kind == 'if':
            c = self.eval(st[2], env)
            if not isinstance(c, bool):
                raise FormaError("'if' needs true/false, got %s" % typename(c), pos)
            if c:
                self.run_block(st[3], Env(env), collect)
            elif st[4] is not None:
                self.run_block(st[4], Env(env), collect)

    # ---- expressions ------------------------------------------------------

    def eval(self, e, env):
        k, pos = e[0], e[1]
        if k == 'num':
            return Q(e[2], e[3])
        if k in ('str', 'bool'):
            return e[2]
        if k == 'name':
            try:
                return env.lookup(e[2])
            except KeyError:
                raise FormaError("unknown name '%s'%s" % (e[2], suggest(e[2], env.names())), pos)
        if k == 'enum':
            return Enum(e[2])
        if k == 'ternary':
            c = self.eval(e[2], env)
            if not isinstance(c, bool):
                raise FormaError("the condition before '?' must be true/false, got %s" % typename(c), pos)
            return self.eval(e[3] if c else e[4], env)
        if k == 'index':
            obj, idx = self.eval(e[2], env), self.eval(e[3], env)
            if not isinstance(obj, list):
                raise FormaError("only lists can be indexed with [ ], got %s" % typename(obj), pos)
            if not isinstance(idx, Q) or idx.dim is not None or idx.v != int(idx.v):
                raise FormaError('a list index must be a whole number like [0], got %s' % show(idx), pos)
            i = int(idx.v)
            if not 0 <= i < len(obj):
                raise FormaError('index %d is outside the list (it has %d items, so use 0...%d)'
                                 % (i, len(obj), len(obj) - 1), pos)
            return obj[i]
        if k == 'list':
            return [self.eval(x, env) for x in e[2]]
        if k == 'neg':
            v = self.eval(e[2], env)
            if isinstance(v, Q):
                return Q(-v.v, v.dim)
            if isinstance(v, list):
                return [self.arith('*', x, Q(-1), pos) for x in v]
            raise FormaError("can't negate %s" % typename(v), pos)
        if k == 'not':
            v = self.eval(e[2], env)
            if not isinstance(v, bool):
                raise FormaError("'!' needs true/false, got %s" % typename(v), pos)
            return not v
        if k == 'range':
            lo, hi = self.eval(e[2], env), self.eval(e[3], env)
            for v in (lo, hi):
                if not isinstance(v, Q) or v.dim is not None or v.v != int(v.v):
                    raise FormaError('ranges need whole plain numbers, like 0..<4', pos)
            end = int(hi.v) + (1 if e[4] else 0)
            return [Q(i) for i in range(int(lo.v), end)]
        if k == 'bin':
            op = e[2]
            if op in ('&&', '||'):
                a = self.eval(e[3], env)
                if not isinstance(a, bool):
                    raise FormaError("'%s' needs true/false, got %s" % (op, typename(a)), pos)
                if (op == '&&' and not a) or (op == '||' and a):
                    return a
                b = self.eval(e[4], env)
                if not isinstance(b, bool):
                    raise FormaError("'%s' needs true/false, got %s" % (op, typename(b)), pos)
                return b
            a, b = self.eval(e[3], env), self.eval(e[4], env)
            if op in ('<', '<=', '>', '>=', '==', '!='):
                return self.compare(op, a, b, pos)
            return self.arith(op, a, b, pos)
        if k == 'member':
            obj = self.eval(e[2], env)
            return self.get_member(obj, e[3], pos)
        if k == 'call':
            callee, args, closure = e[2], e[3], e[4]
            argv = [(lbl, self.eval(x, env), p) for lbl, x, p in args]
            clo = Closure(closure[2], closure[3], env, closure[1]) if closure else None
            if callee[0] == 'member':
                obj = self.eval(callee[2], env)
                return self.call_method(obj, callee[3], argv, clo, callee[1])
            fn = self.eval(callee, env)
            self.call_env = env
            return self.call(fn, argv, clo, pos)
        raise FormaError('internal: unknown node %s' % k, pos)

    def arith(self, op, a, b, pos):
        if isinstance(a, Q) and isinstance(b, Q):
            return q_arith(op, a, b, pos)
        if isinstance(a, list) and isinstance(b, list) and op in '+-':
            if len(a) != len(b):
                raise FormaError("can't %s lists of different lengths (%d and %d)" % (op, len(a), len(b)), pos)
            return [self.arith(op, x, y, pos) for x, y in zip(a, b)]
        if isinstance(a, list) and isinstance(b, Q) and op in '*/':
            return [self.arith(op, x, b, pos) for x in a]
        if isinstance(a, Q) and isinstance(b, list) and op == '*':
            return [self.arith(op, a, x, pos) for x in b]
        if op == '+' and (isinstance(a, str) or isinstance(b, str)):
            return show(a) + show(b)
        raise FormaError("can't use '%s' with %s and %s" % (op, typename(a), typename(b)), pos)

    def compare(self, op, a, b, pos):
        if isinstance(a, Q) and isinstance(b, Q):
            if a.dim and b.dim and a.dim != b.dim:
                raise FormaError("can't compare %s (%r) with %s (%r)" % (typename(a), a, typename(b), b), pos)
            x, y = a.v, b.v
            return {'<': x < y - 1e-9, '<=': x <= y + 1e-9, '>': x > y + 1e-9, '>=': x >= y - 1e-9,
                    '==': abs(x - y) <= 1e-9, '!=': abs(x - y) > 1e-9}[op]
        if op in ('==', '!='):
            if isinstance(a, Enum) and isinstance(b, Enum):
                eq = a.name == b.name
            else:
                eq = type(a) == type(b) and a == b
            return eq if op == '==' else not eq
        raise FormaError("can't compare %s with %s using '%s'" % (typename(a), typename(b), op), pos)

    def get_member(self, obj, name, pos):
        if isinstance(obj, Module):
            if name in obj.env.vars and not name.startswith(' '):
                return obj.env.vars[name]
            raise FormaError("%s has nothing called '%s'%s. It has: %s"
                             % (typename(obj), name, suggest(name, obj.names()), ', '.join(obj.names()) or 'nothing'), pos)
        if isinstance(obj, Shape):
            if name == 'bbox':
                bb = bbox_of(obj.world())
                if bb is None:
                    raise FormaError('this shape is empty, so it has no bounding box', pos)
                if obj.is2d:
                    bb = ((bb[0][0], bb[0][1], 0.0), (bb[1][0], bb[1][1], 0.0))
                return BBox(*bb)
            if name in ('width', 'depth', 'height'):
                return self.get_member(self.get_member(obj, 'bbox', pos), name, pos)
            if name == 'area':
                if not obj.is2d:
                    raise FormaError('.area is for 2D shapes; 3D shapes have .volume', pos)
                return Q(volume(obj.world()), 'area')
            if name == 'volume':
                if obj.is2d:
                    raise FormaError('a 2D shape has no volume; use .area', pos)
                return Q(volume(obj.world()), 'vol')
            if name in SHAPE_METHODS:
                raise FormaError("'%s' is a method — call it like .%s(...)" % (name, name), pos)
            props = ['bbox', 'width', 'depth', 'height', 'area', 'volume']
            raise FormaError("a shape has no property '%s'%s. Try: %s"
                             % (name, suggest(name, props + SHAPE_METHODS), ', '.join(props)), pos)
        if isinstance(obj, BBox):
            return obj.get(name, pos)
        if isinstance(obj, list):
            if name == 'count':
                return Q(len(obj))
            if name in ('first', 'last'):
                if not obj:
                    raise FormaError('the list is empty', pos)
                return obj[0] if name == 'first' else obj[-1]
            if name in ('x', 'y', 'z'):
                i = 'xyz'.index(name)
                if i >= len(obj):
                    raise FormaError("this list has %d items, so it has no .%s" % (len(obj), name), pos)
                return obj[i]
        if isinstance(obj, Q) and name in UNITS and UNITS[name][1] == obj.dim:
            return Q(obj.v / UNITS[name][0])  # e.g. size.mm -> plain number
        raise FormaError("%s has no property '%s'" % (typename(obj), name), pos)

    # ---- calls --------------------------------------------------------------

    def call(self, fn, argv, clo, pos):
        if isinstance(fn, Builtin):
            return fn.fn(argv, clo, pos)
        if isinstance(fn, Function):
            return self.call_function(fn, argv, clo, pos)
        if isinstance(fn, Component):
            return self.call_component(fn, argv, clo, pos)
        raise FormaError("%s can't be called like a function" % typename(fn), pos)

    def bind_params(self, comp, argv, pos):
        names = [p[0] for p in comp.params]
        a = Args(comp.name, argv, pos, names, names)
        env = Env(comp.env)
        for pname, default in comp.params:
            if a.has(pname):
                val = a.raw(pname)
            elif default is not None:
                val = self.eval(default, env)
            else:
                raise FormaError("%s needs '%s:'" % (comp.name, pname), pos)
            env.define(pname, val, pos)
        return env

    def call_function(self, fn, argv, clo, pos):
        if clo is not None:
            raise FormaError("function '%s' doesn't take a { } block" % fn.name, pos)
        env = self.bind_params(fn, argv, pos)
        body = fn.body
        if len(body) == 1 and body[0][0] == 'expr':
            return self.eval(body[0][2], env)  # single expression: implicit return, like Swift
        self.func_depth += 1
        try:
            self.run_block(body, env, [])
        except ReturnSignal as r:
            return r.value
        finally:
            self.func_depth -= 1
        raise FormaError("function '%s' ended without 'return'" % fn.name, fn.pos)

    def call_component(self, comp, argv, clo, pos):
        names = [p[0] for p in comp.params]
        a = Args(comp.name, argv, pos, names, names)
        env = Env(comp.env)
        for pname, default in comp.params:
            if a.has(pname):
                val = a.raw(pname)
            elif default is not None:
                val = self.eval(default, env)
            else:
                raise FormaError("%s needs '%s:'" % (comp.name, pname), pos)
            env.define(pname, val, pos)
        env.define('children', self.run_closure(clo) if clo else [], pos)
        shapes = []
        self.run_block(comp.body, env, shapes)
        if not shapes:
            raise FormaError("component '%s' didn't create any shapes" % comp.name, pos)
        return combine(shapes, comp.name, pos)

    def run_closure(self, clo, values=()):
        env = Env(clo.env)
        if len(values) != len(clo.params):
            raise FormaError('this block expects %d value(s) (%s) but gets %d'
                             % (len(clo.params), ', '.join(clo.params) or 'none', len(values)), clo.pos)
        for name, v in zip(clo.params, values):
            env.define(name, v, clo.pos)
        shapes = []
        self.run_block(clo.body, env, shapes)
        return shapes

    def children(self, name, argv, clo, pos):
        shapes = []
        for label, v, apos in argv:
            if label is not None:
                raise FormaError("%s doesn't take '%s:' — put shapes inside { }" % (name, label), apos)
            flatten_shapes(v, shapes)
        if clo:
            shapes += self.run_closure(clo)
        return shapes

    # ---- builtins: shapes -----------------------------------------------------

    def b_Sphere(self, argv, clo, pos):
        a = Args('Sphere', argv, pos, ['r', 'd', 'segments'], ['r'])
        r = a.radius()
        seg = segments_for(r, a.number('segments', None))
        return Shape(prim_sphere(r, seg))

    def b_Box(self, argv, clo, pos):
        a = Args('Box', argv, pos, ['size', 'width', 'depth', 'height', 'center'], ['size'])
        if a.has('size'):
            v = a.raw('size')
            if isinstance(v, list):
                if len(v) != 3:
                    raise FormaError('Box: size: needs 3 values [width, depth, height]', a.vals['size'][1])
                sx, sy, sz = (self._len_of(x, 'Box size', a.vals['size'][1]) for x in v)
            else:
                sx = sy = sz = a.length('size')
        else:
            sx, sy, sz = a.length('width'), a.length('depth'), a.length('height')
        for s in (sx, sy, sz):
            if s <= 0:
                raise FormaError('Box: all sizes must be greater than 0', pos)
        return Shape(prim_box(sx, sy, sz, -sz / 2 if a.flag('center') else 0.0))

    def _len_of(self, v, what, pos):
        if not isinstance(v, Q) or v.dim == 'angle':
            raise FormaError('%s: expected a length, got %s' % (what, typename(v)), pos)
        return v.v

    def b_Cylinder(self, argv, clo, pos):
        a = Args('Cylinder', argv, pos, ['r', 'd', 'h', 'segments', 'center'], ['r'])
        r = a.radius()
        h = a.positive('h', a.length('h'))
        seg = segments_for(r, a.number('segments', None))
        return Shape(prim_cone(r, r, h, seg, -h / 2 if a.flag('center') else 0.0))

    def b_Cone(self, argv, clo, pos):
        a = Args('Cone', argv, pos, ['r1', 'd1', 'r2', 'd2', 'h', 'segments', 'center'], [])
        r1 = a.radius('r1', 'd1')
        if a.has('r2') and a.has('d2'):
            raise FormaError('Cone: give either r2: or d2:, not both', pos)
        r2 = a.length('r2') if a.has('r2') else a.length('d2') / 2 if a.has('d2') else 0.0
        if r2 < 0:
            raise FormaError('Cone: the top size must not be negative', pos)
        h = a.positive('h', a.length('h'))
        seg = segments_for(max(r1, r2), a.number('segments', None))
        return Shape(prim_cone(r1, r2, h, seg, -h / 2 if a.flag('center') else 0.0))

    def b_Torus(self, argv, clo, pos):
        a = Args('Torus', argv, pos, ['r', 'd', 'tube', 'segments'], ['r'])
        R = a.radius()
        t = a.positive('tube', a.length('tube'))
        if t >= R:
            raise FormaError('Torus: tube: must be smaller than r:', pos)
        seg = segments_for(R + t, a.number('segments', None))
        return Shape(prim_torus(R, t, seg, max(8, segments_for(t))))

    # ---- builtins: combining --------------------------------------------------

    def b_Union(self, argv, clo, pos):
        shapes = self.children('Union', argv, clo, pos)
        is2d = check_same_kind(shapes, 'Union', pos)
        return Shape(csg_union([s.world() for s in shapes]), is2d=is2d)

    def b_Difference(self, argv, clo, pos):
        shapes = self.children('Difference', argv, clo, pos)
        if not shapes:
            raise FormaError('Difference needs at least one shape', pos)
        is2d = check_same_kind(shapes, 'Difference', pos)
        base = shapes[0].world()
        if len(shapes) == 1:
            return Shape(base, is2d=is2d)
        cutter = csg_union([s.world() for s in shapes[1:]])
        if is2d:
            cutter = stretch_z(cutter)
        return Shape(csg_subtract(base, cutter), is2d=is2d)

    def b_Intersection(self, argv, clo, pos):
        shapes = self.children('Intersection', argv, clo, pos)
        if not shapes:
            raise FormaError('Intersection needs at least one shape', pos)
        is2d = check_same_kind(shapes, 'Intersection', pos)
        acc = shapes[0].world()
        for s in shapes[1:]:
            acc = csg_intersect(acc, stretch_z(s.world()) if is2d else s.world())
        return Shape(acc, is2d=is2d)

    def b_Hull(self, argv, clo, pos):
        shapes = self.children('Hull', argv, clo, pos)
        if not shapes:
            raise FormaError('Hull needs at least one shape inside { }', pos)
        is2d = check_same_kind(shapes, 'Hull', pos)
        pts = [v for sh in shapes for p in sh.world() for v in p.v]
        if is2d:
            outline = convex_hull_2d([(x, y) for x, y, _ in pts])
            if len(outline) < 3:
                raise FormaError('Hull: the shapes have no area', pos)
            return Shape(prism2d(outline, 'Hull', pos), is2d=True)
        tris = convex_hull_3d(pts)
        if tris is None:
            raise FormaError('Hull: the shapes are flat — a 3D hull needs some thickness', pos)
        return Shape([q for q in (make_poly(t) for t in tris) if q])

    def b_ForEach(self, argv, clo, pos):
        if len(argv) != 1 or argv[0][0] is not None or not isinstance(argv[0][1], list):
            raise FormaError('ForEach needs one list, like ForEach([1, 2, 3]) { x in ... }', pos)
        if clo is None:
            raise FormaError('ForEach needs a block: ForEach(list) { item in ... }', pos)
        out = []
        for item in argv[0][1]:
            out += self.run_closure(clo, [item])
        return out

    # ---- builtins: helpers ----------------------------------------------------

    def b_assert(self, argv, clo, pos):
        if not argv or not isinstance(argv[0][1], bool):
            raise FormaError('assert needs a true/false check, like assert(part.height <= 200mm, "too tall")', pos)
        if not argv[0][1]:
            msg = show(argv[1][1]) if len(argv) > 1 else 'check failed'
            raise FormaError('assertion failed: ' + msg, pos)
        return None

    def b_print(self, argv, clo, pos):
        line = ' '.join(show(v) for _, v, _ in argv)
        self.log.append({'line': pos[0], 'text': line})
        return None

    def _nums(self, name, argv, pos):
        vals = [v for _, v, _ in argv]
        if len(vals) == 1 and isinstance(vals[0], list):
            vals = vals[0]
        if not vals or not all(isinstance(v, Q) for v in vals):
            raise FormaError('%s needs numbers' % name, pos)
        dims = {v.dim for v in vals} - {None}
        if len(dims) > 1:
            raise FormaError('%s: mixed lengths and angles' % name, pos)
        return vals, (dims.pop() if dims else None)

    def b_min(self, argv, clo, pos):
        vals, dim = self._nums('min', argv, pos)
        return Q(min(v.v for v in vals), dim)

    def b_max(self, argv, clo, pos):
        vals, dim = self._nums('max', argv, pos)
        return Q(max(v.v for v in vals), dim)

    def b_abs(self, argv, clo, pos):
        vals, dim = self._nums('abs', argv, pos)
        return Q(abs(vals[0].v), dim)

    def _trig(self, fn, name, argv, pos):
        v = self._one(name, argv, pos, '30deg')
        if v.dim != 'angle':
            raise FormaError('%s needs an angle — add deg or rad, like %s(30deg)' % (name, name), pos)
        return Q(fn(math.radians(v.v)))

    def b_sin(self, argv, clo, pos):
        return self._trig(math.sin, 'sin', argv, pos)

    def b_cos(self, argv, clo, pos):
        return self._trig(math.cos, 'cos', argv, pos)

    def b_tan(self, argv, clo, pos):
        return self._trig(math.tan, 'tan', argv, pos)

    # ---- 2D and extrusion ------------------------------------------------------

    def axis_of(self, v, pos):
        if isinstance(v, Enum) and v.name in ('x', 'y', 'z'):
            return tuple(1.0 if 'xyz'.index(v.name) == i else 0.0 for i in range(3))
        if isinstance(v, list) and len(v) == 3 and all(isinstance(c, Q) and c.dim != 'angle' for c in v):
            axis = tuple(c.v for c in v)
            if all(abs(c) < 1e-12 for c in axis):
                raise FormaError('the axis [0, 0, 0] has no direction', pos)
            return axis
        raise FormaError('an axis is .x, .y, .z or a direction like [1, 1, 0]', pos)

    def points2d(self, v, what, pos):
        if not isinstance(v, list):
            raise FormaError('%s: points: must be a list like [[0mm, 0mm], [10mm, 0mm], [0mm, 10mm]]' % what, pos)
        pts = []
        for i, p in enumerate(v):
            if not (isinstance(p, list) and len(p) == 2 and all(isinstance(c, Q) and c.dim in (None, 'len') for c in p)):
                raise FormaError('%s: point %d must be [x, y] with two lengths, got %s' % (what, i, show(p)), pos)
            pts.append((p[0].v, p[1].v))
        return pts

    def b_Circle(self, argv, clo, pos):
        a = Args('Circle', argv, pos, ['r', 'd', 'segments'], ['r'])
        r = a.radius()
        n = segments_for(r, a.number('segments', None))
        pts = [(r * math.cos(2 * math.pi * i / n), r * math.sin(2 * math.pi * i / n)) for i in range(n)]
        return Shape(prism2d(pts, 'Circle', pos), is2d=True)

    def b_Rect(self, argv, clo, pos):
        a = Args('Rect', argv, pos, ['size', 'width', 'height'], ['size'])
        if a.has('size'):
            v = a.raw('size')
            if isinstance(v, list):
                if len(v) != 2:
                    raise FormaError('Rect: size: needs 2 values [width, height]', a.vals['size'][1])
                w, h = (self._len_of(x, 'Rect size', a.vals['size'][1]) for x in v)
            else:
                w = h = a.length('size')
        else:
            w, h = a.length('width'), a.length('height')
        if w <= 0 or h <= 0:
            raise FormaError('Rect: sizes must be greater than 0', pos)
        pts = [(-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)]
        return Shape(prism2d(pts, 'Rect', pos), is2d=True)

    def b_Polygon(self, argv, clo, pos):
        a = Args('Polygon', argv, pos, ['points', 'sides', 'r', 'd'], ['points'])
        if a.has('points'):
            if a.has('sides') or a.has('r') or a.has('d'):
                raise FormaError('Polygon: use either points: or sides: with r:/d:', pos)
            pts = self.points2d(a.raw('points'), 'Polygon', a.vals['points'][1])
        else:
            n = a.number('sides')
            if n != int(n) or n < 3:
                raise FormaError('Polygon: sides: must be a whole number, 3 or more', a.vals['sides'][1])
            r = a.radius()
            n = int(n)
            pts = [(r * math.cos(2 * math.pi * i / n), r * math.sin(2 * math.pi * i / n)) for i in range(n)]
        return Shape(prism2d(pts, 'Polygon', pos), is2d=True)

    def do_extrude(self, shape, argv, pos):
        a = Args('extrude', argv, pos, ['height', 'twist', 'scale', 'slices', 'center'], ['height'])
        h = a.positive('height', a.length('height'))
        twist = math.radians(a.angle('twist', 0.0))
        sc = a.raw('scale', None)
        if sc is None:
            sx = sy = 1.0
        elif isinstance(sc, Q) and sc.dim is None:
            sx = sy = sc.v
        elif isinstance(sc, list) and len(sc) == 2 and all(isinstance(c, Q) and c.dim is None for c in sc):
            sx, sy = sc[0].v, sc[1].v
        else:
            raise FormaError('extrude: scale: must be a plain number like 0.5 or [x, y]', a.vals['scale'][1])
        if sx < 0 or sy < 0:
            raise FormaError('extrude: scale: must not be negative', a.vals['scale'][1])
        z0 = -h / 2 if a.flag('center') else 0.0
        polys = shape.world()
        if twist == 0 and sx == 1 and sy == 1:
            out = [make_poly([(x, y, z * h + z0) for x, y, z in p.v], p.c) for p in polys]
            return Shape([p for p in out if p])
        step = {'draft': 10.0, 'normal': 5.0, 'fine': 2.0}[QUALITY_NAME[0]]
        n = a.number('slices', None)
        n = int(n) if n is not None else max(1, int(math.ceil(abs(math.degrees(twist)) / step)))
        if n < 1:
            raise FormaError('extrude: slices: must be 1 or more', pos)
        out = []
        for p in slice_z(polys, n):
            for tri in fan(p.v):
                m = []
                for x, y, t in tri:
                    X, Y = x * (1 + (sx - 1) * t), y * (1 + (sy - 1) * t)
                    c, s_ = math.cos(twist * t), math.sin(twist * t)
                    m.append((X * c - Y * s_, X * s_ + Y * c, t * h + z0))
                q = make_poly(m, p.c)
                if q:
                    out.append(q)
        return Shape(out)

    def do_revolve(self, shape, argv, pos):
        a = Args('revolve', argv, pos, ['angle', 'segments'], ['angle'])
        ang = a.angle('angle', 360.0)
        if not 0 < ang <= 360:
            raise FormaError('revolve: angle: must be between 0deg and 360deg', pos)
        polys = shape.world()
        xs = [v[0] for p in polys for v in p.v]
        if min(xs) < -1e-6:
            raise FormaError('revolve: the profile must be on the right side of the axis (x ≥ 0), '
                             'but it reaches x = %s. Move it with .at(x: ...)' % Q(min(xs), 'len'), pos)
        full = ang > 360 - 1e-9
        n = a.number('segments', None)
        n = int(n) if n is not None else max(3, int(math.ceil(segments_for(max(xs)) * ang / 360)))
        if full:  # the start and end caps would touch each other, so they are dropped
            polys = [p for p in polys if not (all(v[2] < 1e-6 for v in p.v) or all(v[2] > 1 - 1e-6 for v in p.v))]
        A = math.radians(ang)
        out = []
        for p in slice_z(polys, n):
            for tri in fan(p.v):
                m = []
                for x, y, t in reversed(tri):
                    th = 0.0 if (full and t > 1 - 1e-9) else A * t
                    m.append((x * math.cos(th), x * math.sin(th), y))
                q = make_poly(m, p.c)
                if q:
                    out.append(q)
        return Shape(out)

    def _flat_children(self, name, clo, pos):
        if clo is None:
            raise FormaError('%s needs 2D shapes inside { }' % name, pos)
        shapes = self.run_closure(clo)
        if not shapes:
            raise FormaError('%s { } is empty' % name, pos)
        if not all(s.is2d for s in shapes):
            raise FormaError('%s { } takes 2D shapes (Circle, Rect, Polygon)' % name, pos)
        return combine(shapes, name, pos)

    def b_Extrude(self, argv, clo, pos):
        return self.do_extrude(self._flat_children('Extrude', clo, pos), argv, pos)

    def b_Revolve(self, argv, clo, pos):
        return self.do_revolve(self._flat_children('Revolve', clo, pos), argv, pos)

    # ---- math (names follow Swift) ----------------------------------------------

    def _one(self, name, argv, pos, example='2'):
        if len(argv) != 1 or argv[0][0] is not None or not isinstance(argv[0][1], Q):
            raise FormaError('%s needs one number, like %s(%s)' % (name, name, example), pos)
        return argv[0][1]

    def _plain(self, name, argv, pos):
        v = self._one(name, argv, pos)
        if v.dim is not None:
            raise FormaError('%s needs a plain number, got %s' % (name, typename(v)), pos)
        return v.v

    def b_floor(self, argv, clo, pos):
        v = self._one('floor', argv, pos, '2.7')
        return Q(math.floor(v.v), v.dim)

    def b_ceil(self, argv, clo, pos):
        v = self._one('ceil', argv, pos, '2.1')
        return Q(math.ceil(v.v), v.dim)

    def b_round(self, argv, clo, pos):
        v = self._one('round', argv, pos, '2.5')
        return Q(math.copysign(math.floor(abs(v.v) + 0.5), v.v), v.dim)

    def b_sign(self, argv, clo, pos):
        v = self._one('sign', argv, pos, '-3')
        return Q((v.v > 0) - (v.v < 0))

    def b_pow(self, argv, clo, pos):
        if len(argv) != 2 or any(l is not None for l, _, _ in argv):
            raise FormaError('pow needs two numbers, like pow(2, 10)', pos)
        return self.arith('^', argv[0][1], argv[1][1], pos)

    def b_exp(self, argv, clo, pos):
        try:
            return Q(math.exp(self._plain('exp', argv, pos)))
        except OverflowError:
            raise FormaError('exp: the result is too large', pos)

    def _log(self, fn, name, argv, pos):
        x = self._plain(name, argv, pos)
        if x <= 0:
            raise FormaError('%s needs a number greater than 0' % name, pos)
        return Q(fn(x))

    def b_log(self, argv, clo, pos):
        return self._log(math.log, 'log', argv, pos)

    def b_log10(self, argv, clo, pos):
        return self._log(math.log10, 'log10', argv, pos)

    def b_sqrt(self, argv, clo, pos):
        v = self._one('sqrt', argv, pos, '16')
        if v.dim == 'angle' or (v.dim and DIM_EXP[v.dim] % 2):
            raise FormaError("sqrt of %s doesn't give a length or a number" % typename(v), pos)
        if v.v < 0:
            raise FormaError('sqrt of a negative number', pos)
        return Q(math.sqrt(v.v), EXP_DIM[DIM_EXP[v.dim] // 2])

    def _inv(self, fn, name, argv, pos, limit=True):
        x = self._plain(name, argv, pos)
        if limit and not -1 <= x <= 1:
            raise FormaError('%s needs a number between -1 and 1' % name, pos)
        return Q(math.degrees(fn(x)), 'angle')

    def b_asin(self, argv, clo, pos):
        return self._inv(math.asin, 'asin', argv, pos)

    def b_acos(self, argv, clo, pos):
        return self._inv(math.acos, 'acos', argv, pos)

    def b_atan(self, argv, clo, pos):
        return self._inv(math.atan, 'atan', argv, pos, limit=False)

    def b_atan2(self, argv, clo, pos):
        if len(argv) != 2 or any(l is not None for l, _, _ in argv) or not all(isinstance(v, Q) for _, v, _ in argv):
            raise FormaError('atan2 needs two numbers: atan2(y, x)', pos)
        y, x = argv[0][1], argv[1][1]
        if y.dim and x.dim and y.dim != x.dim or 'angle' in (x.dim, y.dim):
            raise FormaError('atan2: y and x must be the same kind (both lengths or both numbers)', pos)
        return Q(math.degrees(math.atan2(y.v, x.v)), 'angle')

    def _vec(self, name, v, pos):
        if not (isinstance(v, list) and v and all(isinstance(c, Q) for c in v)):
            raise FormaError('%s needs a list of numbers like [1, 2, 3]' % name, pos)
        return v

    def b_norm(self, argv, clo, pos):
        if len(argv) != 1:
            raise FormaError('norm needs one list, like norm([3mm, 4mm])', pos)
        v = self._vec('norm', argv[0][1], pos)
        sq = Q(0)
        for c in v:
            sq = self.arith('+', sq, self.arith('*', c, c, pos), pos)
        return self.b_sqrt([(None, sq, pos)], None, pos)

    def b_dot(self, argv, clo, pos):
        if len(argv) != 2:
            raise FormaError('dot needs two lists', pos)
        a, b = self._vec('dot', argv[0][1], pos), self._vec('dot', argv[1][1], pos)
        if len(a) != len(b):
            raise FormaError('dot: the lists must have the same length', pos)
        acc = Q(0)
        for x, y in zip(a, b):
            acc = self.arith('+', acc, self.arith('*', x, y, pos), pos)
        return acc

    def b_cross(self, argv, clo, pos):
        if len(argv) != 2:
            raise FormaError('cross needs two lists of 3 numbers', pos)
        a, b = self._vec('cross', argv[0][1], pos), self._vec('cross', argv[1][1], pos)
        if len(a) != 3 or len(b) != 3:
            raise FormaError('cross needs two lists of 3 numbers', pos)
        m = lambda x, y: self.arith('*', x, y, pos)
        d = lambda x, y: self.arith('-', x, y, pos)
        return [d(m(a[1], b[2]), m(a[2], b[1])), d(m(a[2], b[0]), m(a[0], b[2])), d(m(a[0], b[1]), m(a[1], b[0]))]

    def b_stride(self, argv, clo, pos):
        a = Args('stride', argv, pos, ['from', 'to', 'through', 'by'])
        if a.has('to') == a.has('through'):
            raise FormaError('stride needs either to: (end excluded) or through: (end included)', pos)
        start, end, step = a.raw('from'), a.raw('to' if a.has('to') else 'through'), a.raw('by')
        for v in (start, end, step):
            if not isinstance(v, Q):
                raise FormaError('stride needs numbers, like stride(from: 0mm, to: 50mm, by: 10mm)', pos)
        dims = {v.dim for v in (start, end, step)} - {None}
        if len(dims) > 1:
            raise FormaError('stride: from:, to: and by: must be the same kind', pos)
        if step.v == 0:
            raise FormaError('stride: by: must not be 0', pos)
        dim = dims.pop() if dims else None
        out, i = [], 0
        inclusive = a.has('through')
        while True:
            v = start.v + i * step.v
            if (step.v > 0 and (v > end.v + 1e-9 if inclusive else v >= end.v - 1e-9)) or \
               (step.v < 0 and (v < end.v - 1e-9 if inclusive else v <= end.v + 1e-9)):
                break
            out.append(Q(v, dim))
            i += 1
            if i > 100000:
                raise FormaError('stride makes more than 100000 values', pos)
        return out

    def b_concat(self, argv, clo, pos):
        out = []
        for _, v, apos in argv:
            if not isinstance(v, list):
                raise FormaError('concat joins lists, got %s' % typename(v), apos)
            out += v
        return out

    # ---- shape methods --------------------------------------------------------

    def closure_value(self, clo, values):
        env = Env(clo.env)
        if len(values) != len(clo.params):
            raise FormaError('this block expects %d value(s) but gets %d — write it like { item in ... }'
                             % (len(clo.params), len(values)), clo.pos)
        for name, v in zip(clo.params, values):
            env.define(name, v, clo.pos)
        if len(clo.body) == 1 and clo.body[0][0] == 'expr':
            return self.eval(clo.body[0][2], env)
        self.func_depth += 1
        try:
            self.run_block(clo.body, env, [])
        except ReturnSignal as r:
            return r.value
        finally:
            self.func_depth -= 1
        raise FormaError("this block has several lines, so it needs 'return'", clo.pos)

    def call_method(self, obj, name, argv, clo, pos):
        if isinstance(obj, Module):
            self.call_env = None
            return self.call(self.get_member(obj, name, pos), argv, clo, pos)
        if isinstance(obj, list) and name in ('map', 'filter'):
            if clo is None or argv:
                raise FormaError('.%s needs a block: list.%s { item in ... }' % (name, name), pos)
            if name == 'map':
                return [self.closure_value(clo, [x]) for x in obj]
            out = []
            for x in obj:
                keep = self.closure_value(clo, [x])
                if not isinstance(keep, bool):
                    raise FormaError('.filter block must give true/false, got %s' % typename(keep), clo.pos)
                if keep:
                    out.append(x)
            return out
        if not isinstance(obj, Shape):
            if isinstance(obj, list) and all(isinstance(x, Shape) for x in obj) and obj and name in SHAPE_METHODS:
                return [self.call_method(x, name, argv, clo, pos) for x in obj]
            raise FormaError("%s has no method '%s'" % (typename(obj), name), pos)
        if name not in SHAPE_METHODS:
            raise FormaError("a shape has no method '%s'%s. Available: %s"
                             % (name, suggest(name, SHAPE_METHODS), ', '.join(SHAPE_METHODS)), pos)
        flat = obj.is2d
        if name in ('at', 'move'):
            a = Args('.' + name, argv, pos, ['x', 'y', 'z'], ['x', 'y', 'z'])
            if flat and a.has('z'):
                raise FormaError('a 2D shape has no z — extrude it first, then move it up', a.vals['z'][1])
            d = (a.length('x', 0.0), a.length('y', 0.0), a.length('z', 0.0))
            p = obj.pos
            return obj.derive(pos=(p[0] + d[0], p[1] + d[1], p[2] + d[2]))
        if name == 'rotate':
            a = Args('.rotate', argv, pos, ['x', 'y', 'z', 'by', 'around'])
            if not argv:
                raise FormaError('.rotate needs an angle, like .rotate(z: 45deg) or .rotate(by: 30deg, around: [1, 1, 0])', pos)
            if a.has('by') or a.has('around'):
                if a.has('x') or a.has('y') or a.has('z'):
                    raise FormaError('.rotate: use either x:/y:/z: or by:/around:, not both', pos)
                axis = self.axis_of(a.raw('around', Enum('z')), a.vals['around'][1] if a.has('around') else pos)
                if flat and (abs(axis[0]) > 1e-12 or abs(axis[1]) > 1e-12):
                    raise FormaError('a 2D shape can only rotate around z', pos)
                R = rot_axis(axis, math.radians(a.angle('by')))
            else:
                if flat and (a.has('x') or a.has('y')):
                    raise FormaError('a 2D shape can only rotate around z: .rotate(z: 45deg)', pos)
                R = mat_mul(rot_z(math.radians(a.angle('z', 0.0))),
                            mat_mul(rot_y(math.radians(a.angle('y', 0.0))), rot_x(math.radians(a.angle('x', 0.0)))))
            return obj.derive(M=mat_mul(R, obj.M))
        if name == 'scale':
            if len(argv) == 1 and argv[0][0] is None:
                a = Args('.scale', argv, pos, ['factor'], ['factor'])
                f = a.number('factor')
                s = (f, f, 1.0 if flat else f)
            else:
                a = Args('.scale', argv, pos, ['x', 'y', 'z'])
                if flat and a.has('z'):
                    raise FormaError('a 2D shape has no z to scale', pos)
                s = (a.number('x', 1.0), a.number('y', 1.0), a.number('z', 1.0))
            if any(abs(v) < 1e-9 for v in s):
                raise FormaError('.scale: factors must not be 0', pos)
            S = ((s[0], 0, 0), (0, s[1], 0), (0, 0, s[2]))
            return obj.derive(M=mat_mul(S, obj.M))
        if name == 'mirror':
            if len(argv) != 1 or not isinstance(argv[0][1], Enum) or argv[0][1].name not in ('x', 'y', 'z'):
                raise FormaError('.mirror needs an axis: .mirror(.x), .mirror(.y) or .mirror(.z)', pos)
            ax = 'xyz'.index(argv[0][1].name)
            if flat and ax == 2:
                raise FormaError('a 2D shape can only be mirrored with .x or .y', pos)
            S = tuple(tuple((-1.0 if i == ax else 1.0) if i == j else 0.0 for j in range(3)) for i in range(3))
            return obj.derive(M=mat_mul(S, obj.M))
        if name == 'color':
            if not argv or argv[0][0] is not None:
                raise FormaError('.color needs a color, like .color(.orange) or .color("#ff8800", opacity: 0.5)', pos)
            v, apos = argv[0][1], argv[0][2]
            a = Args('.color', argv[1:], pos, ['opacity'])
            cname = v.name if isinstance(v, Enum) else v if isinstance(v, str) else None
            if cname is None:
                raise FormaError('.color needs a color name or "#rrggbb"', apos)
            if not cname.startswith('#'):
                if cname not in COLORS:
                    raise FormaError("unknown color '%s'%s. Available: %s"
                                     % (cname, suggest(cname, COLORS), ', '.join(COLORS)), apos)
                cname = COLORS[cname]
            elif len(cname) != 7 or any(ch not in '0123456789abcdefABCDEF' for ch in cname[1:]):
                raise FormaError('colors in hex look like "#ff8800"', apos)
            op = a.number('opacity', 1.0)
            if not 0 <= op <= 1:
                raise FormaError('.color: opacity must be between 0 and 1', a.vals['opacity'][1])
            if op < 1:
                cname += '%02x' % int(round(op * 255))
            return obj.derive(color=cname)
        if name in ('extrude', 'revolve'):
            if not flat:
                raise FormaError('.%s works on 2D shapes (Circle, Rect, Polygon); this shape is already 3D' % name, pos)
            return self.do_extrude(obj, argv, pos) if name == 'extrude' else self.do_revolve(obj, argv, pos)
        raise FormaError("internal: method '%s'" % name, pos)


def check_same_kind(shapes, what, pos):
    kinds = {s.is2d for s in shapes}
    if len(kinds) > 1:
        raise FormaError("%s mixes 2D and 3D shapes — turn the 2D ones into 3D first with .extrude(height:) "
                         "or .revolve()" % what, pos)
    return kinds.pop() if kinds else False


def combine(shapes, what, pos):
    is2d = check_same_kind(shapes, what, pos)
    if len(shapes) == 1:
        return shapes[0]
    return Shape(csg_union([s.world() for s in shapes]), is2d=is2d)


def stretch_z(polys):
    # 2D shapes are thin prisms (z = 0..1); cutters are stretched to z = -1..2 so caps never coincide
    out = []
    for p in polys:
        q = make_poly([(x, y, 3 * z - 1) for x, y, z in p.v], p.c)
        if q:
            out.append(q)
    return out


def cross2(o, a, b):
    return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])


def clean_outline(pts):
    out = []
    for p in pts:
        if not out or abs(p[0] - out[-1][0]) > 1e-9 or abs(p[1] - out[-1][1]) > 1e-9:
            out.append(p)
    if len(out) > 1 and abs(out[0][0] - out[-1][0]) <= 1e-9 and abs(out[0][1] - out[-1][1]) <= 1e-9:
        out.pop()
    changed = True
    while changed and len(out) >= 3:
        changed = False
        for i in range(len(out)):
            if abs(cross2(out[i - 1], out[i], out[(i + 1) % len(out)])) < 1e-12:
                out.pop(i)
                changed = True
                break
    return out


def point_in_tri(p, a, b, c):
    return cross2(a, b, p) >= -1e-12 and cross2(b, c, p) >= -1e-12 and cross2(c, a, p) >= -1e-12


def ear_clip(pts):
    idx = list(range(len(pts)))
    tris = []
    while len(idx) > 3:
        for k in range(len(idx)):
            ia, ib, ic = idx[k - 1], idx[k], idx[(k + 1) % len(idx)]
            a, b, c = pts[ia], pts[ib], pts[ic]
            if cross2(a, b, c) <= 1e-12:
                continue
            if any(point_in_tri(pts[j], a, b, c) for j in idx if j not in (ia, ib, ic)):
                continue
            tris.append([a, b, c])
            idx.pop(k)
            break
        else:
            return None
    tris.append([pts[i] for i in idx])
    return tris


def prism2d(pts, what, pos):
    pts = clean_outline([(float(x), float(y)) for x, y in pts])
    if len(pts) < 3:
        raise FormaError('%s needs at least 3 points that are not on one line' % what, pos)
    area = sum(pts[i - 1][0] * pts[i][1] - pts[i][0] * pts[i - 1][1] for i in range(len(pts))) / 2
    if abs(area) < 1e-9:
        raise FormaError('%s has no area — are all points on one line, or does the outline cross itself?' % what, pos)
    if area < 0:
        pts.reverse()
    n = len(pts)
    convex = all(cross2(pts[i - 1], pts[i], pts[(i + 1) % n]) >= -1e-12 for i in range(n))
    tris = [pts] if convex else ear_clip(pts)
    if tris is None:
        raise FormaError("%s: the outline crosses itself — check the order of the points" % what, pos)
    out = []
    for t in tris:
        out.append(make_poly([(x, y, 1.0) for x, y in t]))
        out.append(make_poly([(x, y, 0.0) for x, y in reversed(t)]))
    for i in range(n):
        (x1, y1), (x2, y2) = pts[i], pts[(i + 1) % n]
        out.append(make_poly([(x1, y1, 0.0), (x2, y2, 0.0), (x2, y2, 1.0), (x1, y1, 1.0)]))
    return [p for p in out if p]


def slice_z(polys, n):
    cur = polys
    for k in range(1, n):
        nxt = []
        for p in cur:
            split((0.0, 0.0, 1.0), k / n, p, nxt, nxt, nxt, nxt)
        cur = nxt
    return cur


def fan(v):
    for i in range(1, len(v) - 1):
        yield [v[0], v[i], v[i + 1]]


def rot_axis(axis, ang):
    x, y, z = axis
    ln = math.sqrt(x * x + y * y + z * z)
    x, y, z = x / ln, y / ln, z / ln
    c, s_ = math.cos(ang), math.sin(ang)
    C = 1 - c
    return ((c + x * x * C, x * y * C - z * s_, x * z * C + y * s_),
            (y * x * C + z * s_, c + y * y * C, y * z * C - x * s_),
            (z * x * C - y * s_, z * y * C + x * s_, c + z * z * C))


# ---- convex hulls ---------------------------------------------------------------

class _HFace:
    __slots__ = ('v', 'n', 'w', 'out', 'alive')


def convex_hull_3d(points):
    """Quickhull. Returns a list of outward triangles (each 3 points), or None if the points are flat."""
    pts = list({(round(x, 9), round(y, 9), round(z, 9)) for x, y, z in points})
    if len(pts) < 4:
        return None
    size = max(max(p[k] for p in pts) - min(p[k] for p in pts) for k in range(3))
    eps = max(size, 1e-6) * 1e-9

    def sub(a, b):
        return (a[0] - b[0], a[1] - b[1], a[2] - b[2])

    def crs(a, b):
        return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])

    def dot(a, b):
        return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

    ext = []
    for k in range(3):
        ext.append(min(pts, key=lambda p: p[k]))
        ext.append(max(pts, key=lambda p: p[k]))
    a, b = max(((x, y) for x in ext for y in ext), key=lambda xy: dot(sub(xy[0], xy[1]), sub(xy[0], xy[1])))
    ab = sub(b, a)
    c = max(pts, key=lambda p: dot(crs(ab, sub(p, a)), crs(ab, sub(p, a))))
    nrm = crs(ab, sub(c, a))
    ln = math.sqrt(dot(nrm, nrm))
    if ln < eps * max(size, 1e-6):
        return None
    d = max(pts, key=lambda p: abs(dot(nrm, sub(p, a))))
    if abs(dot(nrm, sub(d, a))) / ln < eps * 10:
        return None

    edges = {}
    faces = []

    def make(i, j, k):
        f = _HFace()
        f.v = (i, j, k)
        n = crs(sub(pts[j], pts[i]), sub(pts[k], pts[i]))
        l = math.sqrt(dot(n, n)) or 1.0
        f.n = (n[0] / l, n[1] / l, n[2] / l)
        f.w = dot(f.n, pts[i])
        f.out = []
        f.alive = True
        edges[(i, j)] = f
        edges[(j, k)] = f
        edges[(k, i)] = f
        faces.append(f)
        return f

    def dist(f, p):
        return dot(f.n, p) - f.w

    ia, ib, ic, id_ = (pts.index(q) for q in (a, b, c, d))
    tet = [ia, ib, ic, id_]
    centroid = tuple(sum(pts[i][k] for i in tet) / 4 for k in range(3))
    new = []
    for i, j, k in ((ia, ib, ic), (ia, ic, id_), (ia, id_, ib), (ib, id_, ic)):
        n = crs(sub(pts[j], pts[i]), sub(pts[k], pts[i]))
        if dot(n, sub(centroid, pts[i])) > 0:
            j, k = k, j
        new.append((i, j, k))
    start = [make(*t) for t in new]
    for idx in range(len(pts)):
        if idx in tet:
            continue
        for f in start:
            if dist(f, pts[idx]) > eps:
                f.out.append(idx)
                break
    stack = [f for f in start if f.out]
    while stack:
        f = stack.pop()
        if not f.alive or not f.out:
            continue
        p_idx = max(f.out, key=lambda i: dist(f, pts[i]))
        p = pts[p_idx]
        visible = [f]
        seen = {id(f)}
        q = 0
        while q < len(visible):
            g = visible[q]
            q += 1
            i, j, k = g.v
            for e in ((i, j), (j, k), (k, i)):
                h = edges.get((e[1], e[0]))
                if h is not None and h.alive and id(h) not in seen and dist(h, p) > eps:
                    seen.add(id(h))
                    visible.append(h)
        horizon = []
        orphans = []
        for g in visible:
            i, j, k = g.v
            for e in ((i, j), (j, k), (k, i)):
                h = edges.get((e[1], e[0]))
                if h is None or id(h) not in seen:
                    horizon.append(e)
            orphans += g.out
        for g in visible:
            g.alive = False
            i, j, k = g.v
            for e in ((i, j), (j, k), (k, i)):
                if edges.get(e) is g:
                    del edges[e]
        created = [make(i, j, p_idx) for i, j in horizon]
        for idx in orphans:
            if idx == p_idx:
                continue
            for nf in created:
                if dist(nf, pts[idx]) > eps:
                    nf.out.append(idx)
                    break
        stack += [nf for nf in created if nf.out]
    return [[pts[i] for i in f.v] for f in faces if f.alive]


def convex_hull_2d(points):
    pts = sorted({(round(x, 9), round(y, 9)) for x, y in points})
    if len(pts) < 3:
        return pts
    lower, upper = [], []
    for p in pts:
        while len(lower) >= 2 and cross2(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    for p in reversed(pts):
        while len(upper) >= 2 and cross2(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    return lower[:-1] + upper[:-1]


SHAPE_METHODS = ['at', 'move', 'rotate', 'scale', 'mirror', 'color', 'extrude', 'revolve']


def q_arith(op, a, b, pos):
    da, db = a.dim, b.dim
    if op in '+-%':
        if da and db and da != db:
            verb = {'+': 'add', '-': 'subtract', '%': 'take the remainder of'}[op]
            raise FormaError("can't %s %s (%r) and %s (%r)" % (verb, typename(a), a, typename(b), b), pos)
        if op == '%':
            if b.v == 0:
                raise FormaError('remainder by zero', pos)
            return Q(math.fmod(a.v, b.v), da or db)
        return Q(a.v + b.v if op == '+' else a.v - b.v, da or db)
    if op == '*':
        if 'angle' in (da, db):
            if da and db:
                raise FormaError("can't multiply %r by %r" % (a, b), pos)
            return Q(a.v * b.v, da or db)
        e = DIM_EXP[da] + DIM_EXP[db]
        if e > 3:
            raise FormaError("%r * %r would give mm%s — Forma only knows mm, mm² and mm³" % (a, b, '⁴⁵⁶'[e - 4]), pos)
        return Q(a.v * b.v, EXP_DIM[e])
    if op == '/':
        if b.v == 0:
            raise FormaError('division by zero', pos)
        if 'angle' in (da, db):
            if da == db:
                return Q(a.v / b.v)
            if db:
                raise FormaError("can't divide %s by %s" % (typename(a), typename(b)), pos)
            return Q(a.v / b.v, da)
        e = DIM_EXP[da] - DIM_EXP[db]
        if e < 0:
            raise FormaError("can't divide %s (%r) by %s (%r)" % (typename(a), a, typename(b), b), pos)
        return Q(a.v / b.v, EXP_DIM[e])
    if op == '^':
        if db:
            raise FormaError('the power must be a plain number, got %s' % typename(b), pos)
        if da == 'angle':
            raise FormaError("can't raise an angle to a power", pos)
        if da:
            e = DIM_EXP[da] * b.v
            if e != int(e) or not 0 <= e <= 3:
                raise FormaError("%r ^ %r doesn't give mm, mm² or mm³" % (a, b), pos)
            dim = EXP_DIM[int(e)]
        else:
            dim = None
        if a.v < 0 and b.v != int(b.v):
            raise FormaError("can't raise a negative number to a fractional power", pos)
        try:
            return Q(a.v ** b.v, dim)
        except OverflowError:
            raise FormaError('the number is too large', pos)
    raise FormaError("unknown operator '%s'" % op, pos)


# =============================================================================
# Output: mesh stats, STL, preview
# =============================================================================

def triangles(polys):
    for p in polys:
        v = p.v
        for i in range(1, len(v) - 1):
            yield p.n, v[0], v[i], v[i + 1]


def fix_tjunctions(polys):
    """After booleans a vertex of one face can sit in the middle of a neighbour's edge (a T-junction).
    The mesh is closed geometrically but not topologically, which some slicers dislike.
    Every vertex lying on an edge is inserted into that edge; changed faces are re-triangulated
    around their centre so no zero-area triangles appear."""
    def line_key(a, b):
        d = (b[0] - a[0], b[1] - a[1], b[2] - a[2])
        ln = math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2])
        if ln < 1e-9:
            return None, None
        d = (d[0] / ln, d[1] / ln, d[2] / ln)
        for c in d:
            if abs(c) > 1e-9:
                if c < 0:
                    d = (-d[0], -d[1], -d[2])
                break
        t = a[0] * d[0] + a[1] * d[1] + a[2] * d[2]
        c = (a[0] - t * d[0], a[1] - t * d[1], a[2] - t * d[2])
        return (round(d[0], 4), round(d[1], 4), round(d[2], 4), round(c[0], 3), round(c[1], 3), round(c[2], 3)), d

    lines = {}
    for p in polys:
        v = p.v
        for i in range(len(v)):
            a, b = v[i], v[(i + 1) % len(v)]
            key, d = line_key(a, b)
            if key is None:
                continue
            entry = lines.setdefault(key, (d, {}))
            for q in (a, b):
                entry[1][q] = q[0] * d[0] + q[1] * d[1] + q[2] * d[2]
    for key, (d, pts) in lines.items():
        lines[key] = sorted(pts.items(), key=lambda kv: kv[1])
    out = []
    for p in polys:
        v = p.v
        nv = []
        changed = False
        for i in range(len(v)):
            a, b = v[i], v[(i + 1) % len(v)]
            nv.append(a)
            key, _ = line_key(a, b)
            if key is None:
                continue
            row = lines[key]
            ta = next(t for q, t in row if q == a)
            tb = next(t for q, t in row if q == b)
            lo, hi = min(ta, tb), max(ta, tb)
            mids = [q for q, t in row if lo + 1e-7 < t < hi - 1e-7]
            if mids:
                if ta > tb:
                    mids.reverse()
                nv += mids
                changed = True
        if not changed:
            out.append(p)
            continue
        cx = sum(q[0] for q in nv) / len(nv)
        cy = sum(q[1] for q in nv) / len(nv)
        cz = sum(q[2] for q in nv) / len(nv)
        for i in range(len(nv)):
            t = Poly([(cx, cy, cz), nv[i], nv[(i + 1) % len(nv)]], p.c, p.n, p.w)
            out.append(t)
    return out


def volume(polys):
    vol = 0.0
    for _, a, b, c in triangles(polys):
        vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0])
                + a[2] * (b[0] * c[1] - b[1] * c[0]))
    return vol / 6.0


def write_stl(path, polys):
    tris = list(triangles(polys))
    with open(path, 'wb') as f:
        f.write(b'Forma STL'.ljust(80, b' '))
        f.write(struct.pack('<I', len(tris)))
        for n, a, b, c in tris:
            f.write(struct.pack('<12fH', n[0], n[1], n[2], *a, *b, *c, 0))
    return len(tris)


def render_preview(path, polys, title=''):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    from matplotlib.colors import to_rgba
    from mpl_toolkits.mplot3d.art3d import Poly3DCollection

    bb = bbox_of(polys)
    lo, hi = bb
    size = [max(hi[k] - lo[k], 1e-6) for k in range(3)]
    light = (-0.45, -0.6, 0.66)
    ln = math.sqrt(sum(c * c for c in light))
    light = tuple(c / ln for c in light)
    default = to_rgba('#b8c4d6')
    faces, cols = [], []
    for p in polys:
        base = to_rgba(p.c) if p.c else default
        d = p.n[0] * light[0] + p.n[1] * light[1] + p.n[2] * light[2]
        s = 0.42 + 0.58 * max(0.0, d)
        faces.append(p.v)
        cols.append((base[0] * s, base[1] * s, base[2] * s, base[3]))
    views = [('3D view', 22, -58), ('Front (−Y)', 0, -90), ('Right side (+X)', 0, 0), ('Top', 90, -90)]
    fig = plt.figure(figsize=(11, 11), facecolor='#23272e')
    for idx, (name, elev, azim) in enumerate(views):
        ax = fig.add_subplot(2, 2, idx + 1, projection='3d', facecolor='#23272e')
        e, a = math.radians(elev), math.radians(azim)
        eye = (math.cos(e) * math.cos(a), math.cos(e) * math.sin(a), math.sin(e))
        vis = [i for i, p in enumerate(polys) if p.n[0] * eye[0] + p.n[1] * eye[1] + p.n[2] * eye[2] > 1e-6]
        ax.add_collection3d(Poly3DCollection([faces[i] for i in vis], facecolors=[cols[i] for i in vis],
                                             edgecolors='none', linewidths=0))
        ax.set_xlim(lo[0], hi[0]); ax.set_ylim(lo[1], hi[1]); ax.set_zlim(lo[2], hi[2])
        ax.set_box_aspect(size)
        ax.view_init(elev=elev, azim=azim)
        ax.set_proj_type('ortho')
        ax.set_axis_off()
        ax.set_title(name, color='#d6dbe3', fontsize=12)
    fig.suptitle('%s   %.1f × %.1f × %.1f mm' % (title, size[0], size[1], size[2]), color='white', fontsize=14)
    fig.tight_layout()
    fig.savefig(path, dpi=110, facecolor=fig.get_facecolor())
    plt.close(fig)


# =============================================================================
# Command line
# =============================================================================

def parse_override(text):
    if '=' not in text:
        raise FormaError("-D needs name=value, like -D height=120mm")
    name, val = text.split('=', 1)
    toks = lex(val)
    p = Parser(toks)
    e = p.expr()
    if p.peek().kind != 'eof':
        raise FormaError("-D %s: can't read value '%s'" % (name, val))
    return name.strip(), Interp().eval(e, Interp().globals)


def main(argv=None):
    global quality
    ap = argparse.ArgumentParser(description='Forma: build 3D models from Swift-style code.')
    ap.add_argument('file', help='.forma source file')
    ap.add_argument('-o', '--output', help='STL output path (default: next to the source)')
    ap.add_argument('--preview', help='also render a PNG preview with 4 views')
    ap.add_argument('-D', dest='defines', action='append', default=[], help='override a param: -D size=40mm')
    ap.add_argument('--quality', choices=list(QUALITY), default='normal')
    ap.add_argument('--check', action='store_true', help="evaluate only, don't write files")
    ap.add_argument('--json', action='store_true', help='machine-readable report (for tools and AI)')
    args = ap.parse_args(argv)
    quality = QUALITY[args.quality]
    QUALITY_NAME[0] = args.quality

    report = {'ok': False, 'file': args.file}
    t0 = time.time()
    try:
        with open(args.file, encoding='utf-8') as f:
            src = f.read()
        overrides = dict(parse_override(d) for d in args.defines)
        interp = Interp(overrides, args.file)
        shape = interp.run(Parser(lex(src, os.path.abspath(args.file))).program())
        polys = shape.world()
        bb = bbox_of(polys)
        if bb is None:
            raise FormaError('the result is empty — check your Difference/Intersection')
        out = None
        polys = fix_tjunctions(polys)
        ntri = sum(len(p.v) - 2 for p in polys)
        holes = open_edges(polys)
        if not args.check:
            out = args.output or os.path.splitext(args.file)[0] + '.stl'
            ntri = write_stl(out, polys)
            if args.preview:
                render_preview(args.preview, polys, os.path.basename(args.file))
        report.update({
            'ok': True, 'output': out, 'preview': args.preview if not args.check else None,
            'size_mm': [round(bb[1][k] - bb[0][k], 3) for k in range(3)],
            'bbox_mm': {'min': [round(c, 3) for c in bb[0]], 'max': [round(c, 3) for c in bb[1]]},
            'volume_mm3': round(volume(polys), 1), 'triangles': ntri, 'watertight': holes == 0, 'open_edges': holes,
            'params': {k: show(v) for k, v in interp.params.items()},
            'log': interp.log, 'seconds': round(time.time() - t0, 2),
        })
    except FormaError as e:
        report['error'] = {'message': e.msg, 'line': e.line, 'column': e.col,
                           'file': os.path.relpath(e.file) if e.file else args.file}
    except OSError as e:
        report['error'] = {'message': str(e), 'line': None, 'column': None}

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    elif report['ok']:
        for entry in report['log']:
            print('[%s line %d] %s' % (entry.get('kind', 'print'), entry['line'], entry['text']))
        sx, sy, sz = report['size_mm']
        print('✓ %s' % args.file)
        print('  size:      %.1f × %.1f × %.1f mm' % (sx, sy, sz))
        print('  volume:    %.1f cm³' % (report['volume_mm3'] / 1000))
        print('  triangles: %d   (%.2fs)' % (report['triangles'], report['seconds']))
        print('  closed:    %s' % ('yes, ready to print' if report['watertight'] else
                                   'NO — %d open edges, the slicer may need to repair it' % report['open_edges']))
        if report['params']:
            print('  params:    ' + ', '.join('%s = %s' % kv for kv in report['params'].items()))
        if report['output']:
            print('  wrote:     ' + report['output'] + (' and ' + report['preview'] if report['preview'] else ''))
    else:
        err = report['error']
        efile = err.get('file') or args.file
        loc = '%s:%s:%s' % (efile, err['line'], err['column']) if err['line'] else efile
        print('%s: error: %s' % (loc, err['message']), file=sys.stderr)
        if err['line'] and os.path.exists(efile):
            lines = open(efile, encoding='utf-8').read().split('\n')
            if 0 < err['line'] <= len(lines):
                print('    ' + lines[err['line'] - 1], file=sys.stderr)
                print('    ' + ' ' * (err['column'] - 1) + '^', file=sys.stderr)
    return 0 if report['ok'] else 1


if __name__ == '__main__':
    sys.exit(main())
