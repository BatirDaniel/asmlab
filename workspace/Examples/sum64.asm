; sum64.asm - adds two 64-bit numbers
; asmlab: x64

EXTERN ExitProcess:PROC

.data
sum     QWORD 0

.code
main PROC
        sub     rsp, 40                 ; shadow space + stack alignment for the call
        mov     rax, 5                  ; RAX = 5
        add     rax, 6                  ; RAX = 11
        mov     sum, rax                ; sum = 11
        mov     ecx, 0                  ; exit code
        call    ExitProcess
main ENDP
END
