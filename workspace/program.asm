; program.asm - 32-bit console program (Irvine32)

INCLUDE Irvine32.inc

.data
message BYTE "Hello from AsmLab!", 0

.code
main PROC
        mov     edx, OFFSET message     ; EDX = address of the string
        call    WriteString             ; print the string
        call    Crlf
        exit
main ENDP
END main
