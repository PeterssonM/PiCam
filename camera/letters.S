	.section .rodata
	.global picam_letters
	.hidden picam_letters
picam_letters:
	.incbin "letters.bin"
	.section .note.GNU-stack,"",%progbits
