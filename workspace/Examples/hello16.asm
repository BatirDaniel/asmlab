; hello16.asm - 16-bit DOS program (Irvine16), runs in DOSBox-X

INCLUDE Irvine16.inc

.data
message BYTE "Hello from DOS! Press a key...", 0

.code
main PROC
        mov     ax, @data
        mov     ds, ax
        mov     dx, OFFSET message
        call    WriteString
        mov     ah, 0                   ; wait for a key (BIOS INT 16h)
        int     16h
        exit
main ENDP
END main
