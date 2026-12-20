cmake_minimum_required(VERSION 3.10)
project(quest C)

set(CMAKE_C_STANDARD 99)
set(CMAKE_C_STANDARD_REQUIRED ON)

# Компилятор QUEST: исходник -> байт-код .qbc
add_executable(qcc
    src/qcc/main.c
    src/qcc/lex.c
    src/qcc/parse.c
    src/qcc/emit.c
)
target_include_directories(qcc PRIVATE src/qcc src/core src/vm)

# Виртуальная машина QUEST: интерпретатор образов .qbc
add_executable(qvm
    src/vm/runner.c
    src/vm/vm.c
    src/core/qstr.c
    src/core/host_win32.c
)
target_include_directories(qvm PRIVATE src/vm src/core)