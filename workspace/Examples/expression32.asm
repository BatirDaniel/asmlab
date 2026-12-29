; expression32.asm - computes z = (a*a - b) / c (32-bit, Irvine32)

INCLUDE Irvine32.inc

.data
a       SDWORD 7
b       SDWORD 4
c1      SDWORD 5
z       SDWORD ?
vector  WORD 1, 2, 3, 4
message BYTE "z = (a*a - b) / c = ", 0

.code
main PROC
        mov     eax, a                  ; EAX = a
        imul    eax, a                  ; EAX = a*a = 49
        sub     eax, b                  ; EAX = a*a - b = 45
        cdq                             ; EDX:EAX = sign-extended dividend
        idiv    c1                      ; EAX = 45 / 5 = 9
        mov     z, eax                  ; z = 9

        mov     esi, OFFSET vector      ; ESI = address of the array
        mov     ecx, LENGTHOF vector
double: shl     WORD PTR [esi], 1       ; double each element
        add     esi, TYPE vector
        loop    double

        mov     edx, OFFSET message
        call    WriteString
        mov     eax, z
        call    WriteInt                ; print the signed result
        call    Crlf
        exit
main ENDP
END main
