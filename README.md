# token-counter

Mod za Claude Code koji iznad polja za unos prikazuje koliko je tokena razgovor potrošio, koliki je to dio konteksta te koliko si potrošio 5-satnog i tjednog limita pretplate. Kad razgovor prijeđe tvoju granicu, javi se upozorenjem. Javi se i kad potrošiš 80% limita pretplate.

Radi u Claude Codeu: u kartici Code u desktop aplikaciji i u terminalu. U običnom chatu na claude.ai ne radi.

## Instalacija

U terminalu, u Claude Codeu:

```
/plugin install token-counter --marketplace lukamarkovinovic-art/token-counter
```

Iz ljuske:

```bash
claude plugin install token-counter --marketplace lukamarkovinovic-art/token-counter
```

U desktop aplikaciji klikni + pored polja za unos, pa Plugins, pa Add marketplace s `lukamarkovinovic-art/token-counter`, pa Add plugin.

## Korištenje

- `/granica-tokena 350k`: postavlja granicu za upozorenje. Granica ostaje zapamćena za sljedeće razgovore.
- `/granica-tokena`: prikazuje trenutnu granicu. Zadano je 150k.

Iznosi u dolarima su samo procjena, a ne račun.
