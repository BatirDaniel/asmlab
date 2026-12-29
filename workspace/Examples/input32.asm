; input32.asm - reads two numbers and prints their sum (32-bit, Irvine32)

INCLUDE Irvine32.inc

.data
x       SDWORD ?
y       SDWORD ?
askX    BYTE "Enter x: ", 0
askY    BYTE "Enter y: ", 0
result  BYTE "x + y = ", 0

.code
main PROC
        mov     eax, yellow + (blue * 16)
        call    SetTextColor            ; yellow text on a blue background
        mov     edx, OFFSET askX
        call    WriteString
        call    ReadInt                 ; EAX = the number typed
        mov     x, eax
        mov     edx, OFFSET askY
        call    WriteString
        call    ReadInt
        mov     y, eax
        add     eax, x                  ; EAX = x + y
        mov     edx, OFFSET result
        call    WriteString
        call    WriteInt
        call    Crlf
        mov     eax, lightGray + (black * 16)
        call    SetTextColor            ; back to the default colors
        exit
main ENDP
END main
