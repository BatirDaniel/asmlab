// AsmLab: MASM language support for Monaco
// (syntax colors, instruction reference, code analysis, formatter, navigation, themes).
"use strict";
const W = (s) => s.trim().split(/\s+/);
const MASM_INSTR = W(`aaa aad aam aas adc add and bound bsf bsr bswap bt btc btr bts call cbw cdq cdqe clc cld cli cmc cmova cmovae
cmovb cmovbe cmove cmovg cmovge cmovl cmovle cmovna cmovnae cmovnb cmovnbe cmovne cmovng cmovnge cmovnl cmovnle cmovno cmovnp
cmovns cmovnz cmovo cmovp cmovpe cmovpo cmovs cmovz cmp cmps cmpsb cmpsd cmpsw cmpsq cmpxchg cpuid cqo cwd cwde daa das dec div enter
hlt idiv imul in inc ins insb insd insw int into iret iretd ja jae jb jbe jc jcxz je jecxz jrcxz jg jge jl jle jmp jna jnae jnb jnbe jnc jne
jng jnge jnl jnle jno jnp jns jnz jo jp jpe jpo js jz lahf lds lea leave les lfs lgs lods lodsb lodsd lodsw lodsq loop loope loopne
loopnz loopz lss mov movs movsb movsd movsw movsq movsx movsxd movzx mul neg nop not or out outs outsb outsd outsw pop popa popad popf
popfd popfq push pusha pushad pushf pushfd pushfq rcl rcr rdtsc rep repe repne repnz repz ret retn retf rol ror sahf sal sar sbb
scas scasb scasd scasw scasq seta setae setb setbe setc sete setg setge setl setle setna setnae setnb setnbe setnc setne setng setnge
setnl setnle setno setnp setns setnz seto setp setpe setpo sets setz shl shld shr shrd stc std sti stos stosb stosd stosw stosq sub
test xadd xchg xlat xlatb xor fld fst fstp fild fist fistp fadd fsub fmul fdiv faddp fsubp fmulp fdivp fchs fabs fsqrt fcom fcomp
fcompp finit fwait wait`);
const REG_SIZE = {};
[["al ah bl bh cl ch dl dh sil dil spl bpl r8b r9b r10b r11b r12b r13b r14b r15b", 1],
 ["ax bx cx dx si di sp bp r8w r9w r10w r11w r12w r13w r14w r15w cs ds es fs gs ss ip", 2],
 ["eax ebx ecx edx esi edi esp ebp r8d r9d r10d r11d r12d r13d r14d r15d eip", 4],
 ["rax rbx rcx rdx rsi rdi rsp rbp r8 r9 r10 r11 r12 r13 r14 r15 rip", 8]].forEach(([l, n]) => W(l).forEach((r) => (REG_SIZE[r] = n)));
const MASM_REGS = Object.keys(REG_SIZE).concat(W("st xmm0 xmm1 xmm2 xmm3 xmm4 xmm5 xmm6 xmm7"));
const SEG_REGS = W("cs ds es fs gs ss");
const DATA_TYPES = { byte: 1, sbyte: 1, db: 1, word: 2, sword: 2, dw: 2, dword: 4, sdword: 4, dd: 4, real4: 4, fword: 6, df: 6,
  qword: 8, sqword: 8, dq: 8, real8: 8, tbyte: 10, dt: 10, real10: 10 };
const MASM_DIR = W(`.386 .486 .586 .686 .386p .486p .586p .686p .mmx .xmm .model .stack .data .data? .code .const .startup .exit .if .else .elseif
.endif .while .endw .repeat .until .untilcxz .break .continue .list .nolist .xlist .listall .nocref .radix title subtitle include includelib
proc endp end equ textequ macro endm local exitm public extern extrn externdef proto invoke uses option segment ends assume org align even
label struct struc union record typedef dup ptr offset seg type lengthof sizeof length size near far short flat small tiny medium compact
large huge stdcall c pascal basic syscall if ifb ifnb ifidn ifidni ifdif ifdifi ifdef ifndef else elseif endif ifeq ifne rept repeat irp irpc
for forc while exit addr this high low highword lowword mod shl shr eq ne lt le gt ge and or not xor comment echo purge frame catstr
instr substr sizestr`).concat(Object.keys(DATA_TYPES));
const IRVINE_PROCS = W(`CloseFile Clrscr CreateOutputFile Crlf Delay DumpMem DumpRegs GetCommandTail GetDateTime GetMaxXY GetMseconds
GetTextColor Gotoxy IsDigit MsgBox MsgBoxAsk OpenInputFile ParseDecimal32 ParseInteger32 Random32 Randomize RandomRange ReadChar ReadDec
ReadFromFile ReadHex ReadInt ReadKey ReadKeyFlush ReadString SetTextColor Str_compare Str_copy Str_length Str_trim Str_ucase WaitMsg
WriteBin WriteBinB WriteChar WriteDec WriteHex WriteHexB WriteInt WriteStackFrame WriteStackFrameName WriteString WriteToFile WriteWindowsMsg
ReadInt64 WriteInt64 WriteHex64 ReadHex64 WriteDec64 ExitProcess GetStdHandle WriteConsoleA ReadConsoleA Sleep GetTickCount
SetConsoleTextAttribute GetLastError`);
const IRVINE_MACROS = W(`exit mWrite mWriteLn mWriteString mReadString mDump mDumpMem mGotoxy mShow mShowRegister mNewLine mWriteSpace`);
const IRVINE_CONST = W(`black blue green cyan red magenta brown lightGray gray lightBlue lightGreen lightCyan lightRed lightMagenta yellow
white TRUE FALSE NULL STD_OUTPUT_HANDLE STD_INPUT_HANDLE INVALID_HANDLE_VALUE GENERIC_READ GENERIC_WRITE OPEN_EXISTING CREATE_ALWAYS
FILE_ATTRIBUTE_NORMAL DO_NOT_SHARE MB_OK MB_YESNO IDYES IDNO VK_LEFT VK_RIGHT VK_UP VK_DOWN VK_ESCAPE SYSTEMTIME COORD SMALL_RECT
CONSOLE_CURSOR_INFO CONSOLE_SCREEN_BUFFER_INFO @data @code @stack @curseg @filename @version @WordSize ?`);
const lc = (a) => new Set(a.map((x) => x.toLowerCase()));
const SET_INSTR = lc(MASM_INSTR), SET_REG = lc(MASM_REGS), SET_DIR = lc(MASM_DIR), SET_IRV = lc(IRVINE_PROCS),
  SET_IMAC = lc(IRVINE_MACROS), SET_ICONST = lc(IRVINE_CONST);

// ---------------------------------------------------------------- instruction reference
const FLAGS_ALL = "OF SF ZF AF PF CF";
const DOC = {
  mov: ["MOV dest, src", "Copies src into dest. Both operands must have the same size; memory-to-memory is not allowed.", "none"],
  movzx: ["MOVZX dest, src", "Copies a smaller src into a larger register, filling the upper bits with zeros (unsigned).", "none"],
  movsx: ["MOVSX dest, src", "Copies a smaller src into a larger register, extending the sign bit (signed).", "none"],
  movsxd: ["MOVSXD dest, src", "x64: sign-extends a 32-bit src into a 64-bit register.", "none"],
  xchg: ["XCHG a, b", "Exchanges the two operands.", "none"],
  lea: ["LEA reg, mem", "Loads the effective address of mem (not its contents) into reg.", "none"],
  push: ["PUSH src", "ESP -= 4 (RSP -= 8 on x64), then [ESP] = src. 8-bit operands are not allowed.", "none"],
  pop: ["POP dest", "dest = [ESP], then ESP += 4 (RSP += 8 on x64).", "none"],
  pushad: ["PUSHAD", "Pushes EAX, ECX, EDX, EBX, ESP, EBP, ESI, EDI.", "none"], popad: ["POPAD", "Pops EDI, ESI, EBP, (ESP), EBX, EDX, ECX, EAX.", "none"],
  pushfd: ["PUSHFD", "Pushes EFLAGS.", "none"], popfd: ["POPFD", "Pops EFLAGS.", "all"],
  add: ["ADD dest, src", "dest = dest + src.", FLAGS_ALL], adc: ["ADC dest, src", "dest = dest + src + CF (add with carry, for multi-word sums).", FLAGS_ALL],
  sub: ["SUB dest, src", "dest = dest - src.", FLAGS_ALL], sbb: ["SBB dest, src", "dest = dest - src - CF (subtract with borrow).", FLAGS_ALL],
  inc: ["INC dest", "dest = dest + 1. CF is not changed.", "OF SF ZF AF PF"], dec: ["DEC dest", "dest = dest - 1. CF is not changed.", "OF SF ZF AF PF"],
  neg: ["NEG dest", "dest = 0 - dest (two's complement).", FLAGS_ALL],
  mul: ["MUL src", "Unsigned multiply. 8-bit: AX = AL*src. 16-bit: DX:AX = AX*src. 32-bit: EDX:EAX = EAX*src. src cannot be an immediate.", "OF CF"],
  imul: ["IMUL src | IMUL reg, src | IMUL reg, src, imm", "Signed multiply. The one-operand form works like MUL (EDX:EAX = EAX*src).", "OF CF"],
  div: ["DIV src", "Unsigned divide. 32-bit: EAX = EDX:EAX / src, EDX = remainder. Clear EDX first (xor edx, edx). src cannot be an immediate.", "undefined"],
  idiv: ["IDIV src", "Signed divide. 32-bit: EAX = EDX:EAX / src, EDX = remainder. Sign-extend first with CDQ (CWD, CBW for smaller sizes).", "undefined"],
  cbw: ["CBW", "Sign-extends AL into AX.", "none"], cwd: ["CWD", "Sign-extends AX into DX:AX.", "none"], cdq: ["CDQ", "Sign-extends EAX into EDX:EAX.", "none"],
  cwde: ["CWDE", "Sign-extends AX into EAX.", "none"], cdqe: ["CDQE", "x64: sign-extends EAX into RAX.", "none"], cqo: ["CQO", "x64: sign-extends RAX into RDX:RAX.", "none"],
  and: ["AND dest, src", "Bitwise AND. Clears OF and CF.", "OF=0 CF=0 SF ZF PF"], or: ["OR dest, src", "Bitwise OR. Clears OF and CF.", "OF=0 CF=0 SF ZF PF"],
  xor: ["XOR dest, src", "Bitwise exclusive OR. 'xor reg, reg' is the usual way to set a register to 0.", "OF=0 CF=0 SF ZF PF"],
  not: ["NOT dest", "One's complement: inverts every bit.", "none"],
  test: ["TEST a, b", "Bitwise AND that only sets the flags (the result is discarded).", "OF=0 CF=0 SF ZF PF"],
  cmp: ["CMP a, b", "Computes a - b and only sets the flags. Usually followed by a conditional jump.", FLAGS_ALL],
  shl: ["SHL dest, count", "Logical shift left (multiply by 2^count). count is an immediate or CL.", "CF OF SF ZF PF"],
  sal: ["SAL dest, count", "Same as SHL.", "CF OF SF ZF PF"],
  shr: ["SHR dest, count", "Logical shift right (unsigned divide by 2^count). count is an immediate or CL.", "CF OF SF ZF PF"],
  sar: ["SAR dest, count", "Arithmetic shift right: keeps the sign bit (signed divide by 2^count).", "CF OF SF ZF PF"],
  rol: ["ROL dest, count", "Rotate left; the bit shifted out goes into CF and bit 0.", "CF OF"], ror: ["ROR dest, count", "Rotate right.", "CF OF"],
  rcl: ["RCL dest, count", "Rotate left through CF.", "CF OF"], rcr: ["RCR dest, count", "Rotate right through CF.", "CF OF"],
  shld: ["SHLD dest, src, count", "Double-precision shift left: bits from src fill dest.", "CF OF SF ZF PF"],
  shrd: ["SHRD dest, src, count", "Double-precision shift right.", "CF OF SF ZF PF"],
  bt: ["BT a, n", "Copies bit n of a into CF.", "CF"], bts: ["BTS a, n", "Copies bit n into CF, then sets it to 1.", "CF"],
  btr: ["BTR a, n", "Copies bit n into CF, then clears it.", "CF"], btc: ["BTC a, n", "Copies bit n into CF, then inverts it.", "CF"],
  bsf: ["BSF dest, src", "Index of the lowest set bit of src. ZF = 1 if src is 0.", "ZF"], bsr: ["BSR dest, src", "Index of the highest set bit of src.", "ZF"],
  jmp: ["JMP label", "Unconditional jump.", "none"],
  je: ["JE / JZ label", "Jump if equal (ZF = 1).", "reads ZF"], jz: ["JZ label", "Jump if zero (ZF = 1).", "reads ZF"],
  jne: ["JNE / JNZ label", "Jump if not equal (ZF = 0).", "reads ZF"], jnz: ["JNZ label", "Jump if not zero (ZF = 0).", "reads ZF"],
  jg: ["JG label", "Signed: jump if greater (ZF = 0 and SF = OF).", "reads ZF SF OF"], jge: ["JGE label", "Signed: jump if greater or equal (SF = OF).", "reads SF OF"],
  jl: ["JL label", "Signed: jump if less (SF != OF).", "reads SF OF"], jle: ["JLE label", "Signed: jump if less or equal (ZF = 1 or SF != OF).", "reads ZF SF OF"],
  ja: ["JA label", "Unsigned: jump if above (CF = 0 and ZF = 0).", "reads CF ZF"], jae: ["JAE label", "Unsigned: jump if above or equal (CF = 0).", "reads CF"],
  jb: ["JB label", "Unsigned: jump if below (CF = 1).", "reads CF"], jbe: ["JBE label", "Unsigned: jump if below or equal (CF = 1 or ZF = 1).", "reads CF ZF"],
  jc: ["JC label", "Jump if carry (CF = 1).", "reads CF"], jnc: ["JNC label", "Jump if no carry (CF = 0).", "reads CF"],
  js: ["JS label", "Jump if sign (SF = 1, negative result).", "reads SF"], jns: ["JNS label", "Jump if not sign (SF = 0).", "reads SF"],
  jo: ["JO label", "Jump if overflow (OF = 1).", "reads OF"], jno: ["JNO label", "Jump if no overflow.", "reads OF"],
  jp: ["JP label", "Jump if parity even (PF = 1).", "reads PF"], jnp: ["JNP label", "Jump if parity odd.", "reads PF"],
  jcxz: ["JCXZ label", "Jump if CX = 0.", "none"], jecxz: ["JECXZ label", "Jump if ECX = 0.", "none"],
  loop: ["LOOP label", "ECX = ECX - 1; jump if ECX != 0. Set ECX to the iteration count before the loop.", "none"],
  loope: ["LOOPE label", "ECX -= 1; jump if ECX != 0 and ZF = 1.", "none"], loopne: ["LOOPNE label", "ECX -= 1; jump if ECX != 0 and ZF = 0.", "none"],
  call: ["CALL proc", "Pushes the return address and jumps to the procedure.", "none"],
  ret: ["RET [n]", "Returns from a procedure (pops the return address, then adds n to ESP).", "none"],
  enter: ["ENTER size, level", "Creates a stack frame (push ebp; mov ebp, esp; sub esp, size).", "none"],
  leave: ["LEAVE", "Destroys the stack frame (mov esp, ebp; pop ebp).", "none"],
  movsb: ["MOVSB", "[EDI] = [ESI] (byte); ESI and EDI advance by 1 (or go back if DF = 1).", "none"],
  movsw: ["MOVSW", "Copies a word from [ESI] to [EDI].", "none"], movsd: ["MOVSD", "Copies a doubleword from [ESI] to [EDI].", "none"],
  lodsb: ["LODSB", "AL = [ESI]; ESI += 1.", "none"], lodsw: ["LODSW", "AX = [ESI]; ESI += 2.", "none"], lodsd: ["LODSD", "EAX = [ESI]; ESI += 4.", "none"],
  stosb: ["STOSB", "[EDI] = AL; EDI += 1.", "none"], stosw: ["STOSW", "[EDI] = AX; EDI += 2.", "none"], stosd: ["STOSD", "[EDI] = EAX; EDI += 4.", "none"],
  cmpsb: ["CMPSB", "Compares [ESI] with [EDI] and sets the flags.", FLAGS_ALL], scasb: ["SCASB", "Compares AL with [EDI].", FLAGS_ALL],
  rep: ["REP instr", "Repeats a string instruction ECX times.", "none"], repe: ["REPE instr", "Repeats while ZF = 1 and ECX != 0.", "none"],
  repne: ["REPNE instr", "Repeats while ZF = 0 and ECX != 0.", "none"],
  cld: ["CLD", "Clears DF: string instructions move forward.", "DF=0"], std: ["STD", "Sets DF: string instructions move backward.", "DF=1"],
  clc: ["CLC", "Clears CF.", "CF=0"], stc: ["STC", "Sets CF.", "CF=1"], cmc: ["CMC", "Inverts CF.", "CF"],
  xlat: ["XLAT", "AL = [EBX + AL] (table lookup).", "none"], xlatb: ["XLATB", "AL = [EBX + AL] (table lookup).", "none"],
  daa: ["DAA", "Decimal adjust AL after addition (packed BCD).", "SF ZF AF PF CF"], das: ["DAS", "Decimal adjust AL after subtraction (packed BCD).", "SF ZF AF PF CF"],
  aaa: ["AAA", "ASCII adjust after addition (unpacked BCD).", "AF CF"], aas: ["AAS", "ASCII adjust after subtraction.", "AF CF"],
  aam: ["AAM", "ASCII adjust after multiply: AH = AL / 10, AL = AL mod 10.", "SF ZF PF"], aad: ["AAD", "ASCII adjust before divide: AL = AH*10 + AL, AH = 0.", "SF ZF PF"],
  int: ["INT n", "Software interrupt (BIOS/DOS services in real mode, e.g. INT 21h).", "IF TF"],
  nop: ["NOP", "No operation.", "none"], hlt: ["HLT", "Halts the processor (privileged).", "none"], cpuid: ["CPUID", "Processor identification into EAX, EBX, ECX, EDX.", "none"],
  rdtsc: ["RDTSC", "Reads the time-stamp counter into EDX:EAX.", "none"], bswap: ["BSWAP reg", "Reverses the byte order of a 32/64-bit register.", "none"],
  setz: ["SETcc r/m8", "Sets the byte to 1 if the condition is true, else 0 (SETZ, SETNZ, SETL, SETG, ...).", "none"],
};
const IRV_DOC = {
  writestring: ["WriteString", "Writes the null-terminated string at EDX.", "EDX = OFFSET string"],
  writeint: ["WriteInt", "Writes EAX as a signed decimal (with + or -).", "EAX = value"],
  writedec: ["WriteDec", "Writes EAX as an unsigned decimal.", "EAX = value"],
  writehex: ["WriteHex", "Writes EAX as 8 hexadecimal digits.", "EAX = value"], writehexb: ["WriteHexB", "Writes EAX in hex using EBX bytes (1, 2 or 4).", "EAX, EBX = size"],
  writebin: ["WriteBin", "Writes EAX in binary (32 digits).", "EAX = value"], writebinb: ["WriteBinB", "Writes EAX in binary using EBX bytes.", "EAX, EBX = size"],
  writechar: ["WriteChar", "Writes the character in AL.", "AL = character"],
  readint: ["ReadInt", "Reads a signed integer from the keyboard into EAX (OF = 1 if invalid).", "returns EAX"],
  readdec: ["ReadDec", "Reads an unsigned integer into EAX.", "returns EAX"], readhex: ["ReadHex", "Reads a hexadecimal integer into EAX.", "returns EAX"],
  readchar: ["ReadChar", "Waits for one key; returns its ASCII code in AL (no echo).", "returns AL"],
  readstring: ["ReadString", "Reads a line into the buffer at EDX, at most ECX-1 characters.", "EDX = buffer, ECX = size; returns EAX = length"],
  readkey: ["ReadKey", "Checks the keyboard without waiting. ZF = 1 if no key.", "returns AL, AH"],
  crlf: ["Crlf", "Moves the cursor to the start of the next line.", ""],
  clrscr: ["Clrscr", "Clears the console window.", ""], delay: ["Delay", "Pauses for EAX milliseconds.", "EAX = ms"],
  dumpregs: ["DumpRegs", "Prints all registers and flags.", ""], dumpmem: ["DumpMem", "Prints memory in hex.", "ESI = address, ECX = count, EBX = unit size"],
  settextcolor: ["SetTextColor", "Sets the text color: EAX = foreground + background * 16.", "EAX = color"],
  gettextcolor: ["GetTextColor", "Returns the current color in AL.", "returns AL"], gotoxy: ["Gotoxy", "Moves the cursor to row DH, column DL.", "DH = row, DL = column"],
  randomize: ["Randomize", "Seeds the random number generator from the clock.", ""], randomrange: ["RandomRange", "Returns a random number in 0..EAX-1 in EAX.", "EAX = n"],
  random32: ["Random32", "Returns a random 32-bit number in EAX.", "returns EAX"], waitmsg: ["WaitMsg", "Prints 'Press any key...' and waits.", ""],
  str_length: ["Str_length", "Returns the length of a null-terminated string in EAX.", "INVOKE Str_length, ADDR s"],
  str_copy: ["Str_copy", "Copies a string.", "INVOKE Str_copy, ADDR src, ADDR dst"], str_compare: ["Str_compare", "Compares two strings and sets the flags like CMP.", "INVOKE Str_compare, ADDR a, ADDR b"],
  str_ucase: ["Str_ucase", "Converts a string to upper case.", "INVOKE Str_ucase, ADDR s"], str_trim: ["Str_trim", "Removes trailing characters.", "INVOKE Str_trim, ADDR s, char"],
  getmseconds: ["GetMseconds", "Milliseconds since midnight in EAX.", "returns EAX"], msgbox: ["MsgBox", "Shows a message box.", "EDX = text, EBX = caption"],
  isdigit: ["IsDigit", "ZF = 1 if AL is a decimal digit.", "AL = char"], parseinteger32: ["ParseInteger32", "Converts a signed decimal string to EAX.", "EDX = string, ECX = length"],
  exit: ["exit", "Irvine macro: ends the program (INVOKE ExitProcess, 0).", ""], exitprocess: ["ExitProcess", "Windows API: ends the process with the given exit code.", "ECX (x64) or argument"],
  mwrite: ["mWrite \"text\"", "Irvine macro: writes a string literal.", ""], mwriteln: ["mWriteLn \"text\"", "Irvine macro: writes a string literal and a new line.", ""],
};

// error codes: [title, explanation and usual fix]. A = MASM, LNK/L = linker, AL = AsmLab code analysis
const MASM_ERRORS = {
  A2001: ["immediate operand not allowed", "An instruction got a constant where it needs a register or memory (for example MUL 5 or DIV 3). Load the value into a register first."],
  A2004: ["symbol type conflict", "The same name is used as two different kinds of symbol (label and variable, for example). Rename one of them."],
  A2005: ["symbol redefinition", "This name is already defined. Every label, variable and procedure needs a unique name."],
  A2006: ["undefined symbol", "The name is not declared. Check the spelling, declare the variable in .data, or INCLUDE the file that defines it."],
  A2008: ["syntax error", "MASM could not understand the line: a misspelled instruction, a missing comma, or a reserved word used as a name."],
  A2009: ["syntax error in expression", "An expression is malformed; check parentheses and operators."],
  A2022: ["instruction operands must be the same size", "Both operands must have the same size (e.g. mov eax, bx is wrong). Use MOVZX/MOVSX, a smaller register, or PTR."],
  A2023: ["instruction operand must have size", "MASM cannot tell the size of a memory operand. Add BYTE PTR, WORD PTR or DWORD PTR."],
  A2026: ["constant expected", "A constant is required here (for example in DUP or an array size)."],
  A2031: ["must be index or base register", "Only registers can be used inside [ ] for addressing (e.g. [esi + 4])."],
  A2032: ["invalid use of register", "This register cannot be used here (for example a segment register in arithmetic)."],
  A2034: ["must be in segment block", "Code or data is outside a section. Put it after .code or .data."],
  A2048: ["nondigit in number", "A number contains an invalid digit. Hex numbers need an h suffix and must start with a digit: 0FFh, not FFh."],
  A2050: ["real or BCD number not allowed", "This directive does not accept a floating-point number."],
  A2059: ["multiple base registers not allowed", "Only one base register is allowed in an address; use base + index*scale."],
  A2070: ["invalid instruction operands", "This combination of operands does not exist: two memory operands, an immediate destination, or the wrong register."],
  A2071: ["initializer magnitude too large for specified size", "The value does not fit in the type (e.g. 300 in a BYTE). Use a larger type."],
  A2074: ["cannot access label through segment registers", "The label is not addressable here; check ASSUME and the segment."],
  A2075: ["jump destination too far", "A short jump cannot reach the label. Use a near jump or restructure the code."],
  A2083: ["invalid scale value", "The scale in an address must be 1, 2, 4 or 8."],
  A2085: ["instruction or register not accepted in current CPU mode", "Add .386 (or higher) at the top for 32-bit registers and instructions."],
  A2088: ["END directive required at end of file", "Add 'END main' (or END) as the last line of the file."],
  A2107: ["cannot have implicit far jump or call to near label", "The target is in another segment."],
  A2119: ["language type must be specified", "Use .model flat, stdcall at the top of the program, or add a language type to PROTO."],
  A2154: ["syntax error in control-flow directive", "Check the condition of .IF / .WHILE / .REPEAT."],
  A2206: ["missing operator in expression", "Two values are next to each other without an operator."],
  LNK2001: ["unresolved external symbol", "The linker cannot find a procedure. Check its name, INCLUDE Irvine32.inc, or the library."],
  LNK2019: ["unresolved external symbol", "A called procedure is not defined in any linked file."],
  L2029: ["unresolved externals", "The DOS linker cannot find a procedure. Check the name and the Irvine16 library."],
  AL001: ["operand size mismatch", "The two operands have different sizes. Use a register of the right size, MOVZX/MOVSX, or a PTR operator."],
  AL002: ["memory-to-memory operation", "x86 instructions cannot take two memory operands. Load one into a register first."],
  AL003: ["immediate destination", "The destination of the instruction cannot be a constant."],
  AL004: ["immediate operand not allowed", "MUL, DIV, IMUL (one operand) and IDIV need a register or memory operand, not a constant."],
  AL005: ["segment register from immediate", "Segment registers cannot be loaded directly with a constant. Use mov ax, @data / mov ds, ax."],
  AL006: ["8-bit push/pop", "PUSH and POP work only with 16, 32 or 64-bit operands."],
  AL007: ["shift count must be CL or a constant", "The count of a shift or rotate must be an immediate value or the CL register."],
  AL010: ["unknown instruction", "This is not an x86 instruction, a MASM directive or a known macro. Check the spelling."],
  AL011: ["undefined symbol", "The name is not declared in this file. Declare it in .data, define the label, or check the spelling."],
  AL012: ["duplicate definition", "This name is already defined earlier in the file."],
  AL020: ["PROC without ENDP", "Every 'name PROC' needs a matching 'name ENDP'."],
  AL021: ["ENDP does not match PROC", "The name on ENDP must be the same as the open PROC."],
  AL022: ["missing END directive", "The last line of the program should be 'END main'."],
  AL023: ["Irvine procedure without INCLUDE", "Add 'INCLUDE Irvine32.inc' at the top of the file."],
  AL024: ["instruction outside .code", "Instructions must be placed after .code."],
  AL030: ["DIV/IDIV without preparing EDX", "Before a 32-bit DIV clear EDX (xor edx, edx); before IDIV use CDQ. Otherwise the quotient may overflow."],
  AL031: ["LOOP without setting ECX", "LOOP counts down ECX; set ECX to the number of iterations before the loop."],
  AL040: ["can be optimized", "Suggestion only: the code works as written."],
  AL041: ["program may not end", "main has no 'exit', 'ret' or 'ExitProcess' call."],
};

// ---------------------------------------------------------------- parsing helpers
function stripComment(line) {
  let q = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === q) q = null; }
    else if (c === '"' || c === "'") q = c;
    else if (c === ";") return [line.slice(0, i), line.slice(i)];
  }
  return [line, ""];
}
function splitOperands(s) {
  const out = []; let cur = "", q = null, depth = 0;
  for (const c of s) {
    if (q) { cur += c; if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === "[" || c === "(" || c === "<") depth++;
    if (c === "]" || c === ")" || c === ">") depth--;
    if (c === "," && depth <= 0) { out.push(cur.trim()); cur = ""; continue; }
    cur += c;
  }
  if (cur.trim() || out.length) out.push(cur.trim());
  return out;
}
const IDENT = /^[A-Za-z_@?$][\w@?$]*$/;
const NAMED_OPS = ["proc", "endp", "macro", "equ", "=", "textequ", "struct", "struc", "ends", "union", "segment", "label", "record", "typedef", "proto"];
// One source line, split into: label, name (for PROC/data/EQU), op, operands, comment
function parseLine(line) {
  const [code, comment] = stripComment(line);
  const r = { label: null, name: null, op: null, args: "", comment, code, indent: /^\s/.test(line) };
  let rest = code.trim();
  if (!rest) return r;
  let m = rest.match(/^([A-Za-z_@?$][\w@?$]*)::?(?!=)\s*(.*)$/);
  if (m && !SET_REG.has(m[1].toLowerCase())) { r.label = m[1]; rest = m[2]; }
  if (!rest) return r;
  m = rest.match(/^(\S+)\s*(.*)$/);
  const first = m[1], after = m[2];
  const m2 = after.match(/^(\S+)\s*(.*)$/);
  const second = m2 ? m2[1].toLowerCase() : "";
  const fl = first.toLowerCase();
  if (!r.label && IDENT.test(first) && !SET_INSTR.has(fl) && !(SET_DIR.has(fl) && !(fl in DATA_TYPES)) && m2 && (second in DATA_TYPES || NAMED_OPS.includes(second))) {
    r.name = first; r.op = m2[1]; r.args = m2[2];
  } else if (!r.label && /^[A-Za-z_@?$][\w@?$]*\s*=/.test(rest)) {
    const k = rest.indexOf("="); r.name = rest.slice(0, k).trim(); r.op = "="; r.args = rest.slice(k + 1).trim();
  } else { r.op = first; r.args = after; }
  return r;
}
// All symbols defined in the document: name -> {line, kind, type}
function collectSymbols(lines) {
  const syms = new Map(), dups = [], seenLabels = new Map();
  let proc = "";
  const add = (name, line, kind, extra) => {
    const k = name.toLowerCase();
    if (kind === "label") {   // MASM: labels inside a PROC are local to it
      const key = proc + ":" + k;
      if (seenLabels.has(key)) { dups.push({ name, line, first: seenLabels.get(key) }); return; }
      seenLabels.set(key, line);
      if (syms.has(k) && ["label", "param", "local"].includes(syms.get(k).kind)) { if (syms.get(k).kind !== "label") syms.set(k, { name, line, kind }); return; }
      if (syms.has(k)) { dups.push({ name, line, first: syms.get(k).line }); return; }
      syms.set(k, Object.assign({ name, line, kind }, extra || {})); return;
    }
    if (syms.has(k) && !["param", "local"].includes(syms.get(k).kind) && !(syms.get(k).kind === "proto" && kind === "proc")) dups.push({ name, line, first: syms.get(k).line });
    else syms.set(k, Object.assign({ name, line, kind }, extra || {}));
  };
  lines.forEach((ln, i) => {
    const p = parseLine(ln), L = i + 1;
    if (p.label) add(p.label, L, "label");
    if (!p.op) return;
    const op = p.op.toLowerCase();
    if (p.name) {
      if (op === "endp") proc = "";
      if (op === "proc") {
        add(p.name, L, "proc"); proc = p.name.toLowerCase();
        p.args.replace(/\buses\s+[\w\s]+?(?=,|$)/i, "").split(",").forEach((a) => {
          const m = a.trim().match(/^(\w+)\s*:/); if (m && !syms.has(m[1].toLowerCase())) syms.set(m[1].toLowerCase(), { name: m[1], line: L, kind: "param" });
        });
      } else if (op === "macro") {
        add(p.name, L, "macro"); proc = "macro " + p.name.toLowerCase();
        splitOperands(p.args).map((a) => a.split(":")[0].trim()).forEach((a) => a && !syms.has(a.toLowerCase()) && syms.set(a.toLowerCase(), { name: a, line: L, kind: "param" }));
      } else if (op in DATA_TYPES) add(p.name, L, "data", { type: op, init: p.args });
      else if (op === "equ" || op === "=" || op === "textequ") { if (!syms.has(p.name.toLowerCase())) add(p.name, L, "const", { init: p.args }); }
      else if (["struct", "struc", "union", "record", "typedef"].includes(op)) add(p.name, L, "type");
      else if (op === "proto") add(p.name, L, "proto");
      else if (op === "label") add(p.name, L, "data", { type: p.args.trim().toLowerCase() });
    } else if (op === "endm") { proc = "";
    } else if (op === "extern" || op === "extrn" || op === "externdef") {
      splitOperands(p.args).forEach((a) => { const n = a.split(":")[0].trim(); if (n) add(n, L, "extern"); });
    } else if (op === "local") {
      splitOperands(p.args).forEach((a) => { const n = a.split(/[:\[]/)[0].trim(); if (n && !syms.has(n.toLowerCase())) syms.set(n.toLowerCase(), { name: n, line: L, kind: "local" }); });
    }
  });
  return { syms, dups };
}
function operandKind(o, syms) {
  const t = o.trim(), l = t.toLowerCase();
  if (!t) return "none";
  if (SET_REG.has(l)) return "reg";
  if (/^(byte|word|dword|qword|sbyte|sword|sdword|tbyte|fword|real4|real8)\s+ptr\b/i.test(t)) return "mem";
  if (/\[/.test(t)) return "mem";
  if (/^(offset|addr|sizeof|lengthof|type|length|size)\b/i.test(t)) return "imm";
  if (/^[-+]?\d[\da-f]*[hbqotdy]?$/i.test(t) || /^(['"]).*\1$/.test(t)) return "imm";
  const s = syms.get(l);
  if (s && (s.kind === "data" || s.kind === "local" || s.kind === "param")) return "mem";
  if (s && s.kind === "const") return "imm";
  if (SET_ICONST.has(l)) return "imm";
  if (/^[\w@?$]+(\s*[-+*\/]\s*[\w@?$()]+)+$/.test(t)) {
    const parts = t.split(/[-+*\/()\s]+/).filter(Boolean);
    if (parts.every((p) => /^\d/.test(p) || (syms.get(p.toLowerCase()) || {}).kind === "const" || SET_ICONST.has(p.toLowerCase()))) return "imm";
    if (parts.some((p) => (syms.get(p.toLowerCase()) || {}).kind === "data")) return "mem";
  }
  return "other";
}
const memSize = (o, syms) => {
  const m = o.match(/^(\w+)\s+ptr\b/i);
  if (m) return DATA_TYPES[m[1].toLowerCase()] || 0;
  const s = syms.get(o.trim().toLowerCase());
  return s && s.type ? DATA_TYPES[s.type] || 0 : 0;
};

// ---------------------------------------------------------------- code analysis (instant, in the editor)
const RULES = {
  size: "Operand size mismatch", memmem: "Memory-to-memory operations", immdest: "Constant used as destination or MUL/DIV operand",
  unknown: "Unknown instructions", undefined: "Undefined symbols", structure: "PROC/ENDP, END and section structure",
  irvine: "Irvine procedures without INCLUDE", divprep: "DIV/IDIV without preparing EDX", loopecx: "LOOP without setting ECX",
  noexit: "main without exit", suggest: "Optimization suggestions (xor/test)",
};
function analyze(text, opts) {
  opts = opts || {};
  const on = (r) => !opts.rules || opts.rules[r] !== false;
  const lines = text.split("\n");
  const { syms, dups } = collectSymbols(lines);
  const out = [];
  const add = (line, sev, code, msg, col, endCol) => out.push({ line, sev, code, msg, col: col || 1, endCol: endCol || (lines[line - 1] || "").length + 1, source: "Code Analysis" });
  const includes = lines.filter((l) => /^\s*include\s+/i.test(stripComment(l)[0])).map((l) => (stripComment(l)[0].trim().split(/\s+/)[1] || "").toLowerCase());
  const irvine = includes.some((f) => /irvine(16|32|64)?\.inc/.test(f) || f === "macros.inc");
  const otherIncludes = includes.some((f) => !/irvine(16|32|64)?\.inc|macros\.inc/.test(f));
  const x64 = /;\s*asmlab\s*:\s*x64/i.test(text) || /\b(rax|rbx|rcx|rdx|rsi|rdi|rsp|rbp|r8|r9|r1[0-5])\b/i.test(text.replace(/;[^\n]*/g, ""));
  if (on("structure")) dups.forEach((d) => add(d.line, "error", "AL012", `'${d.name}' is already defined on line ${d.first}`));
  const procStack = [];
  let sawCode = false, sawEnd = false, inMacroBody = 0, mainRange = null, ecxSetAt = -1, edxPrepAt = -999, commentBlock = null;
  lines.forEach((raw, i) => {
    const L = i + 1;
    if (commentBlock) { if (raw.includes(commentBlock)) commentBlock = null; return; }
    const cm = raw.match(/^\s*comment\s+(\S)/i);
    if (cm) { if (raw.indexOf(cm[1], raw.indexOf(cm[1]) + 1) < 0) commentBlock = cm[1]; return; }
    const p = parseLine(raw);
    if (!p.op) return;
    const op = p.op.toLowerCase();
    const col = raw.toLowerCase().indexOf(op, p.label ? raw.indexOf(":") : 0) + 1;
    if (op === ".code") sawCode = true;
    if (op === "end") sawEnd = true;
    if (p.name && op === "macro") inMacroBody++;
    if (op === "endm") inMacroBody = Math.max(0, inMacroBody - 1);
    if (p.name && op === "proc") { procStack.push({ name: p.name, line: L }); ecxSetAt = -1; }
    if (p.name && op === "endp") {
      const top = procStack.pop();
      if (on("structure")) {
        if (!top) add(L, "error", "AL021", `ENDP '${p.name}' without a matching PROC`);
        else if (top.name.toLowerCase() !== p.name.toLowerCase()) add(L, "error", "AL021", `ENDP '${p.name}' does not match PROC '${top.name}' (line ${top.line})`);
      }
      if (top && top.name.toLowerCase() === "main") mainRange = [top.line, L];
    }
    if (p.name || op.startsWith(".") || (SET_DIR.has(op) && !SET_INSTR.has(op)) || inMacroBody) return;
    const isInstr = SET_INSTR.has(op);
    const known = isInstr || SET_IMAC.has(op) || (syms.get(op) || {}).kind === "macro";
    if (!known) {
      if (on("unknown") && !otherIncludes) add(L, "error", "AL010", `Unknown instruction '${p.op}'`, col, col + p.op.length);
      return;
    }
    if (!sawCode && isInstr && on("structure")) add(L, "warning", "AL024", "Instruction outside the .code section", col);
    const args = p.args ? splitOperands(p.args) : [];
    const kinds = args.map((a) => operandKind(a, syms));
    if (on("undefined") && !otherIncludes && isInstr && !/^rep/.test(op)) {
      args.forEach((a) => {
        const ids = a.replace(/(['"]).*?\1/g, " ").replace(/(^|[^\w@?$])\d[\da-f]*[hbqotdy]?(?![\w@?$])/gi, "$1 ").match(/[A-Za-z_@?$][\w@?$]*/g) || [];
        ids.forEach((id) => {
          const l = id.toLowerCase();
          if (SET_REG.has(l) || SET_DIR.has(l) || SET_ICONST.has(l) || syms.has(l) || SET_IRV.has(l)) return;
          const re = new RegExp("(?<![\\w@?$])" + id.replace(/[?$@]/g, "\\$&") + "(?![\\w@?$])");
          const mm = re.exec(raw.slice(col)); const c = mm ? col + mm.index + 1 : col;
          add(L, "error", "AL011", `'${id}' is not defined`, c, c + id.length);
        });
      });
    }
    const two = ["mov", "add", "sub", "adc", "sbb", "and", "or", "xor", "cmp", "test", "xchg"];
    if (two.includes(op) && args.length === 2) {
      const [a, b] = args, [ka, kb] = kinds, la = a.toLowerCase(), lb = b.toLowerCase();
      if (on("immdest") && ka === "imm" && op !== "cmp" && op !== "test") add(L, "error", "AL003", "The destination cannot be a constant", col);
      if (on("memmem") && ka === "mem" && kb === "mem") add(L, "error", "AL002", `${p.op.toUpperCase()} cannot use two memory operands; load one into a register first`, col);
      if (on("size") && ka === "reg" && kb === "reg" && REG_SIZE[la] !== REG_SIZE[lb] && !SEG_REGS.includes(la) && !SEG_REGS.includes(lb))
        add(L, "error", "AL001", `Operand sizes differ: ${a} is ${REG_SIZE[la] * 8}-bit, ${b} is ${REG_SIZE[lb] * 8}-bit (use MOVZX/MOVSX)`, col);
      if (on("size") && ((ka === "reg" && kb === "mem") || (ka === "mem" && kb === "reg"))) {
        const r = ka === "reg" ? a : b, mm = ka === "reg" ? b : a, ms = memSize(mm, syms), rs = REG_SIZE[r.toLowerCase()];
        if (ms && rs && ms !== rs && !SEG_REGS.includes(r.toLowerCase()))
          add(L, "error", "AL001", `Operand sizes differ: ${r} is ${rs * 8}-bit, ${mm} is ${ms * 8}-bit`, col);
      }
      if (on("immdest") && op === "mov" && SEG_REGS.includes(la) && (kb === "imm" || /^@data$/i.test(b)))
        add(L, "error", "AL005", `Cannot load ${a.toUpperCase()} with a constant; use: mov ax, ${b} / mov ${a}, ax`, col);
      if (on("suggest") && op === "mov" && ka === "reg" && REG_SIZE[la] >= 2 && /^0+[hbd]?$/i.test(b))
        add(L, "info", "AL040", `'xor ${a}, ${a}' is shorter than 'mov ${a}, 0' (note: it changes the flags)`, col);
      if (on("suggest") && op === "cmp" && ka === "reg" && /^0+[hbd]?$/i.test(b))
        add(L, "info", "AL040", `'test ${a}, ${a}' is the usual way to compare a register with 0`, col);

      if (/^(edx|dx|rdx)$/.test(la) && (op === "mov" || op === "xor" || op === "sub" || op === "and")) edxPrepAt = L;
    }
    if (args[0] && /^(ecx|cx|rcx|cl|ch)$/i.test(args[0]) && !["cmp", "test", "push"].includes(op)) ecxSetAt = L;
    if (["mul", "div", "idiv"].includes(op) || (op === "imul" && args.length === 1)) {
      if (on("immdest") && kinds[0] === "imm") add(L, "error", "AL004", `${p.op.toUpperCase()} cannot take a constant operand; load it into a register first`, col);
      if (on("divprep") && (op === "div" || op === "idiv") && kinds[0] !== "imm") {
        const sz = kinds[0] === "reg" ? REG_SIZE[args[0].toLowerCase()] : memSize(args[0], syms);
        if (sz >= 2 && L - edxPrepAt > 6) add(L, "warning", "AL030", op === "div" ? "Clear EDX before DIV (xor edx, edx), otherwise the result may be wrong or the program may crash" : "Use CDQ before IDIV to sign-extend EAX into EDX", col);
      }
      if (op === "mul" || op === "imul") edxPrepAt = L;   // MUL writes EDX
    }
    if (["cdq", "cwd", "cqo"].includes(op)) edxPrepAt = L;
    if (["push", "pop"].includes(op) && on("size") && kinds[0] === "reg" && REG_SIZE[args[0].toLowerCase()] === 1)
      add(L, "error", "AL006", `${p.op.toUpperCase()} cannot use the 8-bit register ${args[0]}`, col);
    if (["shl", "shr", "sal", "sar", "rol", "ror", "rcl", "rcr"].includes(op) && args.length === 2 && on("size") && kinds[1] === "reg" && args[1].toLowerCase() !== "cl")
      add(L, "error", "AL007", `The shift count must be a constant or CL, not ${args[1]}`, col);
    const inMain = procStack.length && procStack[procStack.length - 1].name.toLowerCase() === "main";
    if (/^loop/.test(op) && on("loopecx") && ecxSetAt < 0 && inMain) add(L, "warning", "AL031", "LOOP uses ECX as the counter, but ECX is never set before it", col);
    const target = args[0] ? args[0].split(",")[0].trim() : "";
    if (on("irvine") && (op === "call" || op === "invoke") && SET_IRV.has(target.toLowerCase()) && !irvine && !x64 && !syms.has(target.toLowerCase()) &&
        !["exitprocess", "getstdhandle", "writeconsolea", "readconsolea", "sleep", "gettickcount", "setconsoletextattribute", "getlasterror"].includes(target.toLowerCase()))
      add(L, "error", "AL023", `${target} is an Irvine library procedure: add INCLUDE Irvine32.inc`, col);
  });
  if (on("structure")) {
    procStack.forEach((p) => add(p.line, "error", "AL020", `PROC '${p.name}' has no matching ENDP`));
    if (!sawEnd && /\S/.test(text)) add(lines.length, "warning", "AL022", "Missing END directive at the end of the file (END main)");
  }
  if (on("noexit") && mainRange) {
    const body = lines.slice(mainRange[0], mainRange[1] - 1).map((l) => stripComment(l)[0].toLowerCase()).join("\n");
    if (!/\b(exit|ret|exitprocess|int\s+21h)\b/.test(body)) add(mainRange[1], "warning", "AL041", "main has no 'exit' or 'ret': the program may run into the next bytes");
  }
  return out;
}

// ---------------------------------------------------------------- formatter (column alignment)
const FMT_DEFAULT = { opCol: 8, argCol: 16, commentCol: 40, useTabs: false, tabSize: 8, keywordCase: "lower", alignData: true, commaSpace: true };
function caseWord(w, mode) {
  const l = w.toLowerCase();
  if (mode === "preserve" || !(SET_INSTR.has(l) || SET_REG.has(l) || SET_DIR.has(l))) return w;
  return mode === "upper" ? w.toUpperCase() : l;
}
function formatArgs(args, o) {
  if (!args.trim()) return "";
  const parts = splitOperands(args).map((a) => a.replace(/(['"]).*?\1|[A-Za-z_@?$.][\w@?$]*/g, (t) => (/^['"]/.test(t) ? t : caseWord(t, o.keywordCase)))
    .replace(/(['"]).*?\1|\s+/g, (t) => (/^['"]/.test(t) ? t : " ")));
  return parts.join(o.commaSpace ? ", " : ",");
}
function padTo(s, col, o) {
  if (s.length >= col) return s + " ";
  if (!o.useTabs) return s + " ".repeat(col - s.length);
  let r = s, len = s.length;
  while (len < col) { r += "\t"; len = (Math.floor(len / o.tabSize) + 1) * o.tabSize; }
  return r;
}
function formatMasm(text, o) {
  o = Object.assign({}, FMT_DEFAULT, o || {});
  let inComment = null;
  return text.split("\n").map((raw) => {
    if (inComment) { if (raw.includes(inComment)) inComment = null; return raw; }
    const cm = raw.match(/^\s*comment\s+(\S)/i);
    if (cm) { if (raw.indexOf(cm[1], raw.indexOf(cm[1]) + 1) < 0) inComment = cm[1]; return raw; }
    const line = raw.replace(/\s+$/, "");
    if (!line.trim()) return "";
    const p = parseLine(line);
    const comment = p.comment.replace(/^;(?=[^\s;])/, "; ").replace(/\s+$/, "");
    if (!p.op && !p.label) return (p.indent ? padTo("", o.opCol, o) : "") + comment.trimStart();
    let s = "";
    const op = (p.op || "").toLowerCase();
    const kw = (w) => (o.keywordCase === "preserve" ? w : o.keywordCase === "upper" ? w.toUpperCase() : w.toLowerCase());
    if (p.name) {
      if (["proc", "endp", "macro", "struct", "struc", "ends", "union", "segment", "proto"].includes(op)) {
        s = p.name + " " + p.op.toUpperCase() + (p.args.trim() ? " " + p.args.trim().replace(/\s+/g, " ") : "");
      } else if (o.alignData) {
        s = padTo(p.name, o.opCol, o) + (op in DATA_TYPES ? p.op.toUpperCase() : op === "=" ? "=" : p.op.toUpperCase());
        if (p.args.trim()) s = padTo(s, o.argCol, o) + formatArgs(p.args, Object.assign({}, o, { keywordCase: "preserve" }));
      } else s = p.name + " " + p.op + (p.args.trim() ? " " + p.args.trim() : "");
    } else if (op.startsWith(".")) {
      s = kw(p.op) + (p.args.trim() ? " " + p.args.trim().replace(/\s+/g, " ") : "");
    } else if (["include", "includelib", "end", "title", "extern", "extrn", "externdef", "option", "public", "assume"].includes(op)) {
      s = p.op.toUpperCase() + (p.args.trim() ? " " + p.args.trim().replace(/\s+/g, " ") : "");
    } else {
      if (p.label) s = p.label + ":";
      if (p.op) {
        s = padTo(s, o.opCol, o) + caseWord(p.op, o.keywordCase);
        const a = formatArgs(p.args, o);
        if (a) s = padTo(s, o.argCol, o) + a;
      }
    }
    if (comment) s = padTo(s, o.commentCol, o) + comment;
    return s.replace(/\s+$/, "");
  }).join("\n");
}

// ---------------------------------------------------------------- numbers
function parseNumber(t) {
  let m;
  t = String(t).trim();
  if ((m = t.match(/^-?([0-9][0-9a-f]*)h$/i))) return parseInt(m[1], 16) * (t[0] === "-" ? -1 : 1);
  if ((m = t.match(/^([01]+)[by]$/i))) return parseInt(m[1], 2);
  if ((m = t.match(/^([0-7]+)[oq]$/i))) return parseInt(m[1], 8);
  if ((m = t.match(/^-?([0-9]+)[dt]?$/i))) return parseInt(m[1], 10) * (t[0] === "-" ? -1 : 1);
  if ((m = t.match(/^0x([0-9a-f]+)$/i))) return parseInt(m[1], 16);
  if ((m = t.match(/^'(.)'$/))) return m[1].charCodeAt(0);
  return null;
}
function numberInfo(v) {
  const u = v < 0 ? (v >>> 0) : v;
  const bits = u > 0xffff ? 32 : u > 0xff ? 16 : 8;
  const hex = u.toString(16).toUpperCase();
  const bin = u.toString(2).padStart(bits, "0").replace(/(.{4})(?=.)/g, "$1 ");
  const signed = bits === 8 && u > 127 ? u - 256 : bits === 16 && u > 32767 ? u - 65536 : bits === 32 && u > 2147483647 ? u - 4294967296 : u;
  return `| | |\n|---|---|\n| Decimal | ${u}${signed !== u ? ` (signed ${bits}-bit: ${signed})` : ""} |\n| Hex | ${/^[A-F]/.test(hex) ? "0" : ""}${hex}h |\n| Binary | ${bin}b |` +
    (u >= 32 && u < 127 ? `\n| ASCII | '${String.fromCharCode(u)}' |` : "");
}

// ---------------------------------------------------------------- registration with Monaco
function registerMasm(monaco, hooks) {
  hooks = hooks || {};
  monaco.languages.register({ id: "masm", extensions: [".asm", ".inc"], aliases: ["MASM", "masm"] });
  const lower = (a) => a.map((x) => x.toLowerCase());
  monaco.languages.setMonarchTokensProvider("masm", {
    ignoreCase: true,
    instructions: lower(MASM_INSTR), registers: lower(MASM_REGS), directives: lower(MASM_DIR), irvine: lower(IRVINE_PROCS.concat(IRVINE_MACROS)),
    types: Object.keys(DATA_TYPES).concat(["ptr"]),
    tokenizer: {
      root: [
        [/;.*$/, "comment"],
        [/^\s*comment\s+(\S)/, { token: "comment", next: "@blockcomment.$1" }],
        [/"[^"]*"|'[^']*'/, "string"],
        [/^\s*[A-Za-z_@?$][\w@?$]*::?(?!=)/, "label"],
        [/\b[0-9][0-9A-Fa-f]*[hH]\b|\b[01]+[bByY]\b|\b[0-7]+[oOqQ]\b|\b[0-9]+[dDtT]?\b|\b0x[0-9a-fA-F]+\b/, "number"],
        [/\.[A-Za-z][\w?]*/, { cases: { "@directives": "directive", "@default": "identifier" } }],
        [/[A-Za-z_@?$][\w@?$]*/, { cases: { "@instructions": "instruction", "@registers": "register", "@types": "type",
                                             "@directives": "directive", "@irvine": "library", "@default": "identifier" } }],
        [/[\[\]()]/, "@brackets"],
        [/[+\-*\/,:<>=]/, "delimiter"],
      ],
      blockcomment: [[/(\S)/, { cases: { "$1==$S2": { token: "comment", next: "@pop" }, "@default": "comment" } }], [/./, "comment"]],
    },
  });
  monaco.languages.setLanguageConfiguration("masm", {
    comments: { lineComment: ";" },
    brackets: [["[", "]"], ["(", ")"]],
    autoClosingPairs: [{ open: "[", close: "]" }, { open: "(", close: ")" }, { open: '"', close: '"', notIn: ["string", "comment"] }, { open: "'", close: "'", notIn: ["string", "comment"] }],
    wordPattern: /(-?\d[\da-fA-F]*[hHbBoOqQdDtT]?)|([A-Za-z_@?$.][\w@?$]*)/g,
    folding: { markers: { start: /^\s*\w+\s+(PROC|MACRO|STRUCT)\b|^\s*\.(IF|WHILE|REPEAT)\b/i, end: /^\s*\w*\s*(ENDP|ENDM|ENDS)\b|^\s*\.(ENDIF|ENDW|UNTIL)\b/i } },
  });
  const symsOf = (model) => collectSymbols(model.getLinesContent()).syms;
  const wordAt = (model, pos) => {
    const w = model.getWordAtPosition(pos);
    return w ? { word: w.word, range: new monaco.Range(pos.lineNumber, w.startColumn, pos.lineNumber, w.endColumn) } : null;
  };
  monaco.languages.registerHoverProvider("masm", {
    provideHover(model, pos) {
      const w = wordAt(model, pos); if (!w) return null;
      const l = w.word.toLowerCase();
      if (stripComment(model.getLineContent(pos.lineNumber))[0].length < pos.column - 1) return null;
      const dv = hooks.debugValue && hooks.debugValue(w.word);
      const o = hooks.opts ? hooks.opts() : {};
      const c = [];
      if (o.hoverDocs === false && (DOC[l] || IRV_DOC[l] || REG_SIZE[l] || SET_INSTR.has(l))) { /* instruction help turned off */ }
      else if (o.hoverNumbers === false && /^-?\d/.test(w.word)) { /* number conversions turned off */ }
      else if (DOC[l]) c.push({ value: "```masm\n" + DOC[l][0] + "\n```" }, { value: DOC[l][1] }, { value: "*Flags affected:* " + DOC[l][2] });
      else if (/^set/.test(l) && SET_INSTR.has(l)) c.push({ value: "```masm\n" + w.word.toUpperCase() + " r/m8\n```" }, { value: DOC.setz[1] });
      else if (/^cmov/.test(l) && SET_INSTR.has(l)) c.push({ value: "```masm\n" + w.word.toUpperCase() + " dest, src\n```" }, { value: "Conditional move: copies src into dest only if the condition is true (same conditions as the jumps)." });
      else if (IRV_DOC[l]) c.push({ value: "```masm\ncall " + IRV_DOC[l][0] + "\n```" }, { value: "**Irvine library.** " + IRV_DOC[l][1] }, ...(IRV_DOC[l][2] ? [{ value: "*Uses:* " + IRV_DOC[l][2] }] : []));
      else if (REG_SIZE[l]) c.push({ value: `**${w.word.toUpperCase()}**: ${REG_SIZE[l] * 8}-bit register` });
      else if (/^-?\d/.test(w.word) && parseNumber(w.word) !== null) c.push({ value: numberInfo(parseNumber(w.word)) });
      else {
        const s = symsOf(model).get(l);
        if (s) {
          const kindName = { proc: "procedure", label: "label", data: "variable", const: "constant", macro: "macro", extern: "external symbol", param: "parameter", local: "local variable", type: "type", proto: "prototype" }[s.kind] || s.kind;
          c.push({ value: "```masm\n" + model.getLineContent(s.line).trim() + "\n```" }, { value: `*${kindName}*, line ${s.line}` });
          if (s.kind === "const") { const v = parseNumber((s.init || "").trim()); if (v !== null) c.push({ value: numberInfo(v) }); }
        }
      }
      if (dv) c.unshift({ value: "**Value now:** `" + dv + "`" });
      return c.length ? { range: w.range, contents: c } : null;
    },
  });
  monaco.languages.registerDefinitionProvider("masm", {
    provideDefinition(model, pos) {
      const w = wordAt(model, pos); if (!w) return null;
      const s = symsOf(model).get(w.word.toLowerCase());
      return s ? { uri: model.uri, range: new monaco.Range(s.line, 1, s.line, model.getLineMaxColumn(s.line)) } : null;
    },
  });
  const findRefs = (model, word) => {
    const re = new RegExp("(?<![\\w@?$.])" + word.replace(/[?$@.]/g, "\\$&") + "(?![\\w@?$])", "gi");
    const res = [];
    model.getLinesContent().forEach((ln, i) => {
      const code = stripComment(ln)[0].replace(/(['"]).*?\1/g, (m) => " ".repeat(m.length));
      let m; while ((m = re.exec(code))) res.push(new monaco.Range(i + 1, m.index + 1, i + 1, m.index + 1 + m[0].length));
    });
    return res;
  };
  monaco.languages.registerReferenceProvider("masm", {
    provideReferences(model, pos) {
      const w = wordAt(model, pos); if (!w) return [];
      const l = w.word.toLowerCase();
      if (!symsOf(model).has(l) && !REG_SIZE[l]) return [];
      return findRefs(model, w.word).map((range) => ({ uri: model.uri, range }));
    },
  });
  const renameReject = "Only labels, variables, procedures, macros and constants defined in this file can be renamed.";
  monaco.languages.registerRenameProvider("masm", {
    provideRenameEdits(model, pos, newName) {
      const w = wordAt(model, pos);
      if (!w || !symsOf(model).has(w.word.toLowerCase())) return { edits: [], rejectReason: renameReject };
      if (!IDENT.test(newName) || SET_INSTR.has(newName.toLowerCase()) || SET_REG.has(newName.toLowerCase()) || SET_DIR.has(newName.toLowerCase()))
        return { edits: [], rejectReason: "'" + newName + "' is not a valid MASM name." };
      return { edits: findRefs(model, w.word).map((range) => ({ resource: model.uri, textEdit: { range, text: newName }, versionId: undefined })) };
    },
    resolveRenameLocation(model, pos) {
      const w = wordAt(model, pos);
      if (!w || !symsOf(model).has(w.word.toLowerCase())) return { range: w ? w.range : new monaco.Range(1, 1, 1, 1), text: w ? w.word : "", rejectReason: renameReject };
      return { range: w.range, text: w.word };
    },
  });
  monaco.languages.registerDocumentHighlightProvider("masm", {
    provideDocumentHighlights(model, pos) {
      const w = wordAt(model, pos); if (!w) return [];
      const l = w.word.toLowerCase();
      if (!symsOf(model).has(l) && !REG_SIZE[l]) return [];
      return findRefs(model, w.word).map((range) => ({ range, kind: monaco.languages.DocumentHighlightKind.Text }));
    },
  });
  monaco.languages.registerDocumentSymbolProvider("masm", {
    provideDocumentSymbols(model) { return documentSymbols(model, monaco); },
  });
  monaco.languages.registerDocumentFormattingEditProvider("masm", {
    provideDocumentFormattingEdits(model) {
      return [{ range: model.getFullModelRange(), text: formatMasm(model.getValue(), hooks.formatOptions && hooks.formatOptions()) }];
    },
  });
  monaco.languages.registerDocumentRangeFormattingEditProvider("masm", {
    provideDocumentRangeFormattingEdits(model, range) {
      const r = new monaco.Range(range.startLineNumber, 1, range.endLineNumber, model.getLineMaxColumn(range.endLineNumber));
      return [{ range: r, text: formatMasm(model.getValueInRange(r), hooks.formatOptions && hooks.formatOptions()) }];
    },
  });
  // light-bulb quick fixes
  monaco.languages.registerCodeActionProvider("masm", {
    provideCodeActions(model, range, ctx) {
      const actions = [];
      const edit = (r, text) => ({ edits: [{ resource: model.uri, textEdit: { range: r, text }, versionId: undefined }] });
      for (const mk of ctx.markers) {
        const L = mk.startLineNumber, ln = model.getLineContent(L), code = typeof mk.code === "object" ? mk.code.value : mk.code;
        const p = parseLine(ln), ind = ln.match(/^\s*/)[0];
        if (code === "AL040" && p.op) {
          const m = mk.message.match(/'([^']+)'/);
          const start = ln.toLowerCase().indexOf(p.op.toLowerCase(), p.label ? ln.indexOf(":") : 0);
          const end = start + stripComment(ln.slice(start))[0].replace(/\s+$/, "").length;
          if (m) actions.push({ title: "Replace with '" + m[1] + "'", kind: "quickfix", diagnostics: [mk], isPreferred: true,
            edit: edit(new monaco.Range(L, start + 1, L, end + 1), m[1].replace(/^(\w+) /, (a, w) => w.padEnd(8))) });
        }
        if (code === "AL022") actions.push({ title: "Add 'END main' at the end", kind: "quickfix", diagnostics: [mk], isPreferred: true,
          edit: edit(new monaco.Range(L, model.getLineMaxColumn(L), L, model.getLineMaxColumn(L)), "\nEND main") });
        if (code === "AL023") actions.push({ title: "Add 'INCLUDE Irvine32.inc'", kind: "quickfix", diagnostics: [mk], isPreferred: true,
          edit: edit(new monaco.Range(1, 1, 1, 1), "INCLUDE Irvine32.inc\n") });
        if (code === "AL030") {
          const idiv = (p.op || "").toLowerCase() === "idiv";
          actions.push({ title: idiv ? "Insert 'cdq' before IDIV" : "Insert 'xor edx, edx' before DIV", kind: "quickfix", diagnostics: [mk], isPreferred: true,
            edit: edit(new monaco.Range(L, 1, L, 1), ind + (idiv ? "cdq" : "xor     edx, edx") + "\n") });
        }
        if (code === "AL005") {
          const m = ln.match(/^(\s*)mov\s+(\w+)\s*,\s*([^;]*?)\s*(;.*)?$/i);
          if (m) actions.push({ title: `Load through AX: mov ax, ${m[3]} / mov ${m[2]}, ax`, kind: "quickfix", diagnostics: [mk], isPreferred: true,
            edit: edit(new monaco.Range(L, 1, L, model.getLineMaxColumn(L)), `${m[1]}mov     ax, ${m[3]}${m[4] ? "   " + m[4] : ""}\n${m[1]}mov     ${m[2]}, ax`) });
        }
        if (code === "AL001" && (p.op || "").toLowerCase() === "mov") {
          const a = splitOperands(p.args);
          if (a.length === 2 && REG_SIZE[a[0].toLowerCase()] > (REG_SIZE[a[1].toLowerCase()] || 9)) {
            const start = ln.toLowerCase().indexOf("mov");
            actions.push({ title: `Use 'movzx ${a[0]}, ${a[1]}' (unsigned)`, kind: "quickfix", diagnostics: [mk], edit: edit(new monaco.Range(L, start + 1, L, start + 4), "movzx") });
            actions.push({ title: `Use 'movsx ${a[0]}, ${a[1]}' (signed)`, kind: "quickfix", diagnostics: [mk], edit: edit(new monaco.Range(L, start + 1, L, start + 4), "movsx") });
          }
        }
        if (code === "AL011" || code === "A2006") {
          const m = mk.message.match(/'([^']+)'|: (\w+)\s*$/);
          const name = m && (m[1] || m[2]);
          const dataLine = model.getLinesContent().findIndex((x) => /^\s*\.data\b/i.test(x));
          if (name && dataLine >= 0) actions.push({ title: `Declare '${name} DWORD ?' in .data`, kind: "quickfix", diagnostics: [mk],
            edit: edit(new monaco.Range(dataLine + 2, 1, dataLine + 2, 1), padTo(name, 8, FMT_DEFAULT) + "DWORD   ?\n") });
        }
      }
      return { actions, dispose() {} };
    },
  });
  monaco.languages.registerCompletionItemProvider("masm", {
    triggerCharacters: ["."],
    provideCompletionItems(model, pos) {
      const w = model.getWordUntilPosition(pos);
      const range = { startLineNumber: pos.lineNumber, endLineNumber: pos.lineNumber, startColumn: w.startColumn, endColumn: w.endColumn };
      const K = monaco.languages.CompletionItemKind, S = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;
      const items = [];
      MASM_INSTR.forEach((x) => items.push({ label: x, kind: K.Keyword, insertText: x, range, detail: DOC[x] ? DOC[x][0] : "instruction", documentation: DOC[x] ? DOC[x][1] : undefined }));
      MASM_REGS.forEach((x) => items.push({ label: x, kind: K.Variable, insertText: x, range, detail: REG_SIZE[x] ? `${REG_SIZE[x] * 8}-bit register` : "register" }));
      MASM_DIR.forEach((x) => items.push({ label: x, kind: K.Module, insertText: x, range, detail: "directive" }));
      IRVINE_PROCS.forEach((x) => items.push({ label: x, kind: K.Function, insertText: x, range, detail: "Irvine library", documentation: IRV_DOC[x.toLowerCase()] ? IRV_DOC[x.toLowerCase()][1] : undefined }));
      for (const s of symsOf(model).values())
        items.push({ label: s.name, kind: { proc: K.Function, label: K.Reference, data: K.Field, const: K.Constant, macro: K.Module }[s.kind] || K.Text,
          insertText: s.name, range, detail: `${s.kind}, line ${s.line}`, sortText: "0" + s.name });
      const snip = (label, detail, body) => items.push({ label, kind: K.Snippet, range, detail, insertText: body, insertTextRules: S, sortText: "1" + label });
      snip("proc", "New procedure", "${1:Name} PROC\n\t$0\n\tret\n${1:Name} ENDP");
      snip("procuses", "Procedure that saves registers", "${1:Name} PROC USES ${2:eax ebx}\n\t$0\n\tret\n${1:Name} ENDP");
      snip("macro", "New macro", "${1:mName} MACRO ${2:param}\n\t$0\nENDM");
      snip("loop", "Counted loop with ECX", "mov\tecx, ${1:10}\n${2:L1}:\n\t$0\n\tloop\t${2:L1}");
      snip("ifelse", "if / else with CMP and jumps", "cmp\t${1:eax}, ${2:ebx}\nj${3|ne,e,le,ge,l,g,be,ae,b,a|}\t${4:Else}\n\t$0\n\tjmp\t${5:EndIf}\n${4:Else}:\n\n${5:EndIf}:");
      snip("while", "while loop", "${1:While}:\n\tcmp\t${2:eax}, ${3:10}\n\tj${4|ge,g,e,ne|}\t${5:EndWhile}\n\t$0\n\tjmp\t${1:While}\n${5:EndWhile}:");
      snip("array", "Walk an array with ESI", "mov\tesi, OFFSET ${1:array}\nmov\tecx, LENGTHOF ${1:array}\n${2:Next}:\n\tmov\teax, [esi]\n\t$0\n\tadd\tesi, TYPE ${1:array}\n\tloop\t${2:Next}");
      snip("print", "Print a string (Irvine)", "mov\tedx, OFFSET ${1:message}\ncall\tWriteString\ncall\tCrlf");
      snip("printint", "Print a signed number (Irvine)", "mov\teax, ${1:value}\ncall\tWriteInt\ncall\tCrlf");
      snip("readint", "Prompt and read an integer (Irvine)", "mov\tedx, OFFSET ${1:prompt}\ncall\tWriteString\ncall\tReadInt\nmov\t${2:x}, eax");
      snip("string", "String variable", "${1:message} BYTE \"${2:text}\", 0");
      snip("program", "Complete Irvine32 program", "INCLUDE Irvine32.inc\n\n.data\n${1:message} BYTE \"${2:Hello}\", 0\n\n.code\nmain PROC\n\tmov\tedx, OFFSET ${1:message}\n\tcall\tWriteString\n\tcall\tCrlf\n\t$0\n\texit\nmain ENDP\nEND main");
      return { suggestions: items };
    },
  });
  monaco.languages.registerSignatureHelpProvider("masm", {
    signatureHelpTriggerCharacters: [" ", ","],
    provideSignatureHelp(model, pos) {
      const before = stripComment(model.getLineContent(pos.lineNumber).slice(0, pos.column - 1))[0];
      const m = before.match(/^\s*(?:\w+:)?\s*(\w+)\s+(.*)$/);
      if (!m) return null;
      const d = DOC[m[1].toLowerCase()];
      if (!d) return null;
      const label = d[0].split("|")[0].trim();
      const params = label.split(/\s+/).slice(1).join(" ").split(",").map((x) => x.trim()).filter(Boolean);
      if (!params.length) return null;
      return { value: { signatures: [{ label, documentation: d[1], parameters: params.map((p) => ({ label: p })) }],
        activeSignature: 0, activeParameter: Math.min((m[2].match(/,/g) || []).length, params.length - 1) }, dispose() {} };
    },
  });

  // color themes
  const tokenRules = (c) => [
    { token: "comment", foreground: c.comment, fontStyle: c.italic ? "italic" : "" }, { token: "instruction", foreground: c.instr, fontStyle: c.bold ? "bold" : "" },
    { token: "directive", foreground: c.dir }, { token: "type", foreground: c.type }, { token: "register", foreground: c.reg },
    { token: "library", foreground: c.lib }, { token: "string", foreground: c.str }, { token: "number", foreground: c.num },
    { token: "label", foreground: c.label }, { token: "identifier", foreground: c.id }, { token: "delimiter", foreground: c.delim },
  ];
  const DARK = { comment: "57A64A", instr: "569CD6", dir: "C586C0", type: "4EC9B0", reg: "9CDCFE", lib: "DCDCAA", str: "D69D85", num: "B5CEA8", label: "FFD68F", id: "DADADA", delim: "B4B4B4" };
  const LIGHT = { comment: "008000", instr: "0000FF", dir: "AF00DB", type: "2B91AF", reg: "8A1BFF", lib: "74531F", str: "A31515", num: "098658", label: "A0522D", id: "000000", delim: "000000" };
  window.ASMLAB_THEMES = { dark: DARK, light: LIGHT };
  monaco.editor.defineTheme("asmlab-dark", { base: "vs-dark", inherit: true, rules: tokenRules(DARK),
    colors: { "editor.background": "#1E1E1E", "editor.foreground": "#DADADA", "editorLineNumber.foreground": "#2B91AF", "editorLineNumber.activeForeground": "#4FC1FF",
      "editor.lineHighlightBorder": "#282828", "editor.selectionBackground": "#264F78", "editorIndentGuide.background1": "#404040", "editorGutter.background": "#1E1E1E",
      "editorWidget.background": "#252526", "editorSuggestWidget.background": "#1F1F1F", "editorSuggestWidget.selectedBackground": "#062F4A", "editorHoverWidget.background": "#252526" } });
  monaco.editor.defineTheme("asmlab-light", { base: "vs", inherit: true, rules: tokenRules(LIGHT),
    colors: { "editor.background": "#FFFFFF", "editorLineNumber.foreground": "#2B91AF", "editorLineNumber.activeForeground": "#2B91AF", "editor.lineHighlightBorder": "#EEEEEE" } });
  monaco.editor.defineTheme("asmlab-blue", { base: "vs", inherit: true, rules: tokenRules(LIGHT),
    colors: { "editor.background": "#FFFFFF", "editorLineNumber.foreground": "#2B91AF", "editor.lineHighlightBackground": "#E8EFFA", "editor.lineHighlightBorder": "#E8EFFA" } });
  monaco.editor.defineTheme("asmlab-hc", { base: "hc-black", inherit: true,
    rules: tokenRules({ comment: "7CA668", instr: "00FFFF", dir: "FF80FF", type: "4EC9B0", reg: "FFFF00", lib: "FFFFFF", str: "FFB0B0", num: "B5FFB5", label: "FFD68F", id: "FFFFFF", delim: "FFFFFF", bold: true }), colors: {} });
}

function documentSymbols(model, monaco) {
  const K = monaco.languages.SymbolKind;
  const res = [];
  let cur = null;
  model.getLinesContent().forEach((ln, i) => {
    const p = parseLine(ln), L = i + 1;
    const r = new monaco.Range(L, 1, L, Math.max(1, model.getLineMaxColumn(L)));
    const op = (p.op || "").toLowerCase();
    if (p.name && op === "proc") { cur = { name: p.name, detail: "PROC", kind: K.Function, range: r, selectionRange: r, children: [] }; res.push(cur); }
    else if (p.name && op === "endp" && cur) { cur.range = new monaco.Range(cur.range.startLineNumber, 1, L, model.getLineMaxColumn(L)); cur = null; }
    else if (p.name && op in DATA_TYPES) res.push({ name: p.name, detail: p.op.toUpperCase(), kind: K.Variable, range: r, selectionRange: r, children: [] });
    else if (p.name && ["equ", "=", "textequ"].includes(op)) res.push({ name: p.name, detail: "EQU", kind: K.Constant, range: r, selectionRange: r, children: [] });
    else if (p.name && op === "macro") res.push({ name: p.name, detail: "MACRO", kind: K.Module, range: r, selectionRange: r, children: [] });
    if (p.label) (cur ? cur.children : res).push({ name: p.label, detail: "label", kind: K.Key, range: r, selectionRange: r, children: [] });
  });
  return res;
}
